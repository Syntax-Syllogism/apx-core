# Dead-code analysis

The public API separates org reads from pure classification and manifest
rendering. Callers supply a structural `DeadConnection` with
`tooling.autoFetchQuery<T>(soql)` and `query<T>(soql)`, each returning
`{ records: T[], done: boolean, totalSize: number }`. Provide complete results
for inventory and bindings. The optional `tooling.query<T>(soql)` reads a
single dependency page, falling back to `tooling.autoFetchQuery` when omitted.
Callers supply authentication.

## Command use case

`dead` has `kind: 'read'` and a required-org descriptor. Its zod schema validates
`classes: true`, manifest dependencies, an optional API-version string and a list
of nonempty ignore patterns. The API version must be a numeric string. See
[command use cases](command-use-cases.md) for the shared descriptor and schema
contract. `run(conn,
options, ctx?)` performs no writes. It reports `inventory`, `bindings`,
`dependencies`, `classify`, then `manifest` (when requested), checking cancellation
between phases. In-flight queries finish before cancellation is observed. The
use case adapts the Salesforce connection and follows `queryMore` for bindings.
An incomplete binding or inventory result throws `incomplete-query`.

With `destructiveManifest: true`, the result adds `manifest: {
destructiveChangesXml, packageXml, members, excluded }`. Each `excluded` entry
records the dropped class `name`, its `reason` (`di-risk` or `referrer`), and
its blocking `blockedBy` references. Member selection takes classification's
removal groups whole and honors `deadOnly` and `includeRisky` (default
`false`); without a manifest, `deadOnly` and `includeRisky` are accepted and
ignored. The XML uses explicit API version, connection version, then the
default. No output path is resolved while reading, so analysis works without a
local Salesforce project.

`writeDeadCodeManifest(result, outputBase, { dryRun? })` writes exactly this
snapshot under `dead-code`, returning the existing `manifestDir`, `manifestFiles`
or `wouldWrite` shape. An empty manifest returns `staleFiles` when either output
file already exists. The writer leaves earlier files on disk. Merge the write
result into the report to surface the stale-file warning. `renderDeadCodeReport(result, {
includeSuppressed, includeRisky, deadOnly, username, manifestDir, dryRun })`
returns the pure human report, including warnings, tables, summary and deployment guidance. When
`result.manifest` is present, the reported manifest count comes from
`result.manifest.members.length` rather than recomputing from `options.deadOnly`,
and any `result.manifest.excluded` entries produce a warning and an
`EXCLUDED FROM MANIFEST` table (`CLASS`, `REASON`, and `BLOCKED BY`). Finding tables
reproduce oclif's `ux.table` layout: box-drawn borders, Title Case headers and a
blank line after each table, without ANSI styling.
`renderDeadCodeReportBlocks(result, options)` returns ordered blocks with
`kind`, `text` and a `key` where applicable. Warning text omits the
`Warning:` prefix and may span multiple lines.

## Inventory, bindings and graph

`fetchClassInventory(conn, options?)` fetches active Apex classes without a
namespace, then fetches symbol tables in batches of 200 IDs. Missing symbol
tables become `null`.

Both fetchers accept `{ concurrency }`, the maximum number of batches queried at
once. It defaults to 4, must be a positive integer (otherwise
`invalid-concurrency` is thrown before any query) and can be raised for large
orgs. The `dead` use case takes the same `concurrency` option and passes it to
both; there, the options schema rejects a bad value first with `ZodError`. The
limit applies to each fetcher separately and does not cover the binding scan.
After a failed batch no further batches are started, and the call rejects without
waiting for batches still in flight.

`scanBindings(conn)` queries the custom metadata sources exported as
`BINDING_SOURCES` concurrently:

| Object                                    | Class-name fields              |
| ----------------------------------------- | ------------------------------ |
| `ApplicationFactory_ServiceBinding__mdt`  | `To__c`, `BindingInterface__c` |
| `ApplicationFactory_SelectorBinding__mdt` | `To__c`                        |
| `ApplicationFactory_DomainBinding__mdt`   | `To__c`                        |
| `DomainProcessBinding__mdt`               | `ClassToInject__c`             |
| `PlatformEvents_Subscription__mdt`        | `Consumer__c`                  |

The returned `boundClasses` map uses trimmed, lowercase class names and binding
labels as values. Callers can import `BINDING_SOURCES` from the public entry
point to inspect or document the default list instead of copying it. `reports`
records source availability and record counts.
An `INVALID_TYPE` error or an unsupported-sObject message marks a source
unavailable; other errors propagate.

`fetchDependencyGraph(conn, candidateIds, options?)` queries
`MetadataComponentDependency` in batches of 200 target IDs. `inbound` maps a
candidate ID to its referrers, including non-Apex components. `outbound` maps
candidate source IDs to the Apex classes they reference. Self references are
discarded and duplicate references are collapsed by ID and component type. A
batch that reaches the 2,000-row cap or returns incomplete results is split and
retried, one half at a time within the batch's concurrency slot. A target whose
own query is still incomplete appears in `incompleteDependencyTargets`.
Classification retains it and the report warns about the incomplete data.

## Classification

`classifyClasses({ candidates, inbound, outbound, boundClasses, ignorePatterns })`
does no queries or writes. Ignore patterns match whole class names,
case-insensitively, with `*` as a wildcard; ignored candidates are excluded
from the scan, while their graph references can still retain other classes.

Bindings, recognized entry points and test classes are initially suppressed.
Entry-point detection covers global classes, REST resources, callable method
and property annotations, webservice methods and supported platform interfaces
(including `Database.InstallHandler`/`InstallHandler`, `Database.Batchable`,
`system.*` contracts, Setup-invoked handlers such as `Auth.SamlJitHandler`,
`Site.UrlRewriter`, `Metadata.DeployCallback`, and `System.SandboxPostCopy`),
as well as entry points in inner classes and those inherited through
`parentClass` chains (resolved against all supplied candidates, including
ignored ones, with cycle and missing parent guards). Inherited matches report
the parent chain (for example, `extends BaseJob: implements Database.Batchable`).
The default lists (`ENTRY_METHOD_ANNOTATIONS` and `ENTRY_INTERFACES`) live in
`src/dead/entryPoints.ts` and are re-exported from the public entry point so
callers can reuse them instead of copying them. Callers can extend the interface
list or remove defaults with `classifyClasses({ entryInterfaces: { include, exclude } })`;
names are trimmed, matched case-insensitively, and stripped of generic
arguments, and `exclude` wins over a conflicting `include`. Property
annotations are checked against the same list as method annotations, but
Salesforce's Tooling API symbol tables do not report `@AuraEnabled` on
properties. This is a data limitation, not a missing rule: an `@AuraEnabled`
property is not detected from a symbol table alone. With a symbol table,
`IsTest` identifies a test; without one, names starting or ending with `Test`
are treated as tests. The detection rules live in `src/dead/entryPoints.ts`.
Entry-point tests in `test/dead/entryPoints.test.ts` use captured symbol-table
fixtures under `test/fixtures/dead/symbol-tables/`, so they run without an org.

Classification repeatedly removes unreferenced classes, safely paired classes
referenced only by tests, and orphaned dependency cycles, stopping at a fixed
point or `MAX_ROUNDS` (50). When `rounds` reaches `MAX_ROUNDS`, one extra round
is planned without applying it; `truncated: true` is set on the result only if
more work remains, and the report emits the max-rounds warning based on that
flag rather than on `rounds` alone. Test-only subjects connected through shared tests
are grouped and evaluated together so a shared test does not keep otherwise dead
subjects alive. A paired test must have no surviving inbound referrer. Tests that
reference ignored classes or surviving non-test candidates block the entire
group and are ineligible for pairing. When `incompleteDependencyTargets` is
non-empty, test pairing is disabled conservatively for the entire classification
run so truncated outbound edges cannot remove tests that cover live classes.
Results are sorted by class name.

| Result array | Meaning                                                                                                   |
| ------------ | --------------------------------------------------------------------------------------------------------- |
| `dead`       | No surviving inbound references, or an orphaned dependency cycle.                                         |
| `testOnly`   | Class referenced only by tests eligible for paired removal.                                               |
| `testOfDead` | Tests paired with a removed subject.                                                                      |
| `retained`   | Candidate blocked by surviving references through tests or incomplete dependency data.                    |
| `suppressed` | Remaining bound classes, entry points and tests; `wouldBeDead` indicates no surviving inbound references. |

Classification alone decides what is safe to delete together.
`removalGroups` partitions every `dead`, `testOnly` and `testOfDead` finding
into `{ subjects, tests, requires }` units: a single unreferenced class, a set of
test-only classes with their tests, or an orphaned cycle with its tests.
`requires` lists the indexes of earlier groups that hold referrers of the group,
such as the caller removed in a previous cascade round. Every inbound referrer of
a member is in its own group or a required one.

These arrays do not enumerate every surviving class. `scanned` counts considered
candidates, and `withoutSymbolTable` counts those with null symbol tables.
Dead classes implementing interfaces or extending a parent carry `risk: 'di'`
and a `riskDetail` when no binding was found. `bindingSources` starts empty;
the caller attaches scan reports. Findings depend on the supplied graph, symbol
tables and known binding sources; consumers should present them for review.

```ts
import { classifyClasses, fetchClassInventory, fetchDependencyGraph, scanBindings } from '@syntax-syllogism/apx-core';

// conn is a caller-supplied DeadConnection.
const candidates = await fetchClassInventory(conn);
const [graph, bindings] = await Promise.all([
  fetchDependencyGraph(
    conn,
    candidates.map(({ id }) => id)
  ),
  scanBindings(conn),
]);
const result = classifyClasses({
  candidates,
  ...graph,
  boundClasses: bindings.boundClasses,
  ignorePatterns: [],
});
result.bindingSources = bindings.reports;
```

## Destructive manifests

`renderDestructiveChanges(members, apiVersion)` and
`renderEmptyPackage(apiVersion)` return XML strings with escaped values and no
filesystem access. The former preserves the supplied member order.

`writeDestructiveManifest(result, { outputBase, apiVersion, deadOnly, dryRun,
includeRisky })` selects from `dead` findings when `deadOnly` is true; otherwise
also from `testOnly` and `testOfDead`. It does not re-derive safety from the
dependency graph: it takes each entry of `result.removalGroups` whole, and only
when every member is selectable and every required group was taken. A member is
not selectable when it is absent from the chosen result arrays or, unless
`includeRisky: true`, has `risk: 'di'`. So a `deadOnly` manifest holds only
groups without tests whose required groups also qualify, and excluding one
member keeps its whole group and every group that requires it. A finding in no
group is never selected. Members are deduplicated by ID and sorted by name.

Dropped findings are recorded in `excluded` with reason `di-risk` for DI-risk
findings and `referrer` otherwise. `blockedBy` lists the inbound referrers that
are not manifest members. A paired test with no such referrer lists the
subjects it would have been removed with. Hand-built results must supply
`removalGroups`. `renderDeadCodeReport` exposes the same opt-in as
`includeRisky` when it recomputes a manifest count.

For an empty selection, the writer checks the two manifest paths and returns
`{ staleFiles }` for any existing files, including in dry-run mode.

Output is `dead-code/destructiveChanges.xml` and `dead-code/package.xml` beneath
the caller's `outputBase`. Dry runs return `manifestDir` and `wouldWrite`; real
runs return `manifestDir` and `manifestFiles`. The writer creates directories
and overwrites existing files. Writes are sequential and can leave partial
output on failure. It neither deploys the manifest nor deletes Apex classes.

See the [error contract](../README.md#errors), [boundary decisions](design/0001-apx-core-boundaries.md),
and `test/dead/` for classification and manifest contract tests.
