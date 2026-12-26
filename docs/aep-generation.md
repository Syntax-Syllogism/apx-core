# AEP generation

Import from `@syntax-syllogism/apx-core`. The generation pipeline separates
metadata acquisition, naming, pure plan construction and filesystem execution.
Callers own authentication, confirmations and printing. Command descriptors
provide zod options schemas with UI hints; use cases validate options as well.
See [command use cases](command-use-cases.md) for descriptors, org requirements
and schema integration.

## Command use cases

`generate`, `generateSelector`, `generateDomain`, `generateUnitOfWork`,
`generateService`, `generateSelectorMethod`, `generateSelectorFieldInjection`,
`generateAction` and `generateCriteria` have `kind: 'write'`. Each has
`descriptor`, `plan(conn, options, ctx?)` and `apply(conn, preview, ctx?)`.
`conn` may be undefined for org-free commands; service uses an optional connection
only for API version. Other object generators require it for describe.

```ts
import { generateSelector, renderGenerationPlan } from '@syntax-syllogism/apx-core';
const options = generateSelector.descriptor.optionsSchema.parse({
  sobject: 'Account',
  flavor: 'at4dx',
});
const preview = await generateSelector.plan(conn, options, {
  projectRoot: '/path/to/project',
  signal,
  onProgress,
});
const lines = renderGenerationPlan(preview);
// Present lines and let the caller choose overwrite or skip.
const result = await generateSelector.apply(conn, preview, {
  overwrite: 'skip',
  signal,
  onProgress,
});
```

`plan` returns `{ commandId, baseDir, files, manualSteps? }`. Each file carries
`artifactId`, relative and absolute paths, content, and `status: 'new' | 'exists'`.
Duplicate paths fail before filesystem inspection. Apply does not trust status:
`skip` uses exclusive creation so existing files are preserved, including ones
that appeared after planning. A removed target can be created again.

`apply` returns the existing `AepCommandResult` shape. Write progress reports
`{ phase: 'write', done, total }` after each created or skipped file. Cancellation
throws `ApxError('cancelled', ..., { created })`, leaving completed writes in place.
An empty fflib unit-of-work plan returns only manual steps and writes no files.
Aggregate fflib unit-of-work selection also includes the manual steps.

Dry runs belong to callers: map the preview to `{ baseDir, created: [], skipped:
[], wouldCreate: files.map(f => f.absolutePath), manualSteps? }`. The CLI's summary
text differs from `renderGenerationPlan`, which lists paths and statuses for UI
previews. Use `renderGenerationResult(outcome, { commandId, manualStepsInResult })`
for CLI summaries and command-specific binding reminders. Setting
`manualStepsInResult: true` prints only manual steps when they are present
(relying on `commandId: 'generate-unitofwork'` alone is deprecated). Neither
renderer prints anything.

## Describe, names and paths

`describeTarget(conn, sobject)` uses a caller-supplied `describeSObject` connection
and returns an `SObjectDescribeView`. `toDescribeView(rawDescribe)` performs the
same pure conversion: it preserves field order while excluding `IsDeleted`
(case-insensitively), fields of type `textarea`, and fields with
`filterable: false`.

SObject API names start with an ASCII letter. The object portion can contain
ASCII letters, digits and single interior underscores. Custom object, custom
metadata and platform event names accept `__c`, `__mdt` and `__e` respectively,
with an optional namespace followed by `__`. The namespace starts with a
letter and contains only letters or digits. Generated Apex and metadata
references retain the full API name.

`buildSObjectNames` strips the namespace and suffix for generated names. It
pluralizes the base for selectors and domains, removing underscores before
applying any uppercase prefix. It uses the unqualified object name for
application-factory binding record names. Field injection derives its default
`SelectorInclusion_<object base>Fields` from the unqualified name with
underscores removed, then truncates the base to fit the 40-character limit.

Apex type names follow the same single-interior-underscore rule as metadata
developer names: they start with an ASCII letter and contain ASCII letters,
digits, and single underscores only between alphanumeric characters (no
consecutive or trailing underscores). Prefixes must follow the same rule so
appending the separator cannot introduce a double underscore. Final generated
type names have a 40-character limit. Selector-method, criteria and action tests
truncate their base to 36 characters before appending `Test`. Service and
SObject tests append `Test` to the full base. `buildSObjectNames` validates the
SObject API name, prefix, and application-factory label; derived class and test
names are validated when the requested artifact group is planned, so domain-only
and unit-of-work-only generation succeed for long names whose selector test name
would exceed 40 characters. Metadata developer names also start with a letter
and have a 40-character limit, allowing only single interior underscores. Invalid
names throw `invalid-identifier` during planning.

`PathResolver` defaults to `main/classes`, `main/schema` and `test/classes`,
with subdirectories by artifact area. Pass an `AepLayout` to customize those
three roots. Each plan path is relative to the output base. Preview and apply
reject absolute paths and paths that resolve outside the base, including
through symbolic links, with `path-outside-output`.

## Pure plans and flavors

Each builder returns `{ artifacts }`; each artifact has `id`, `relativePath`
and rendered `content`. Templates are internal TypeScript strings rendered with
Eta, without runtime template-file reads. Plan construction performs no disk
inspection or writes. XML templates escape all value substitutions and reject characters forbidden by
XML 1.0 with `invalid-xml-value`. The option
schemas accept numeric strings such as `62.0` and `1000.0` for API version
and binding sequence, respectively.

| Builder                                | Output and flavor support                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `buildSelectorPlan`                    | Implementation, interface, test and class metadata for both flavors; optional binding for AT4DX only.    |
| `buildDomainPlan`                      | Implementation, interface, test, trigger and metadata for both flavors; optional binding for AT4DX only. |
| `buildServicePlan`                     | Facade, interface, implementation, exception, test and metadata; optional binding, for both flavors.     |
| `buildUnitOfWorkPlan`                  | AT4DX binding; returns an empty plan for fflib.                                                          |
| `buildSelectorMethodPlan`              | Class, test and metadata for both flavors.                                                               |
| `buildCriteriaPlan`, `buildActionPlan` | Class, test, metadata and domain-process binding for AT4DX only.                                         |
| `buildFieldInjectionPlan`              | Field set and selector inclusion binding for AT4DX only.                                                 |

Requesting an unsupported template/flavor combination throws `template-missing`.
For fflib selectors and domains, set `includeBinding: false`.
`combinePlans(...plans)` concatenates artifacts; duplicate paths are rejected
later by the engine rather than merged.

The exact path and content fixtures under `test/fixtures/golden/` cover each
supported builder and flavor. Refresh them after an intentional output change.

```sh
UPDATE_GOLDEN=1 npx mocha test/aep/artifactGoldens.test.ts
```

## Apply a plan

```ts
import {
  buildServiceNames,
  buildServicePlan,
  GenerationEngine,
  PathResolver,
  resolveOutputBase,
} from '@syntax-syllogism/apx-core';

const plan = buildServicePlan({
  names: buildServiceNames({ basename: 'Billing' }),
  flavor: 'at4dx',
  apiVersion: '60.0',
  paths: new PathResolver(),
  includeBinding: true,
});
const baseDir = await resolveOutputBase('generated-files', '/path/to/project');
const preview = await GenerationEngine.execute(plan, { baseDir, dryRun: true });
// Present plan.artifacts and preview.wouldCreate before applying.
const applied = await GenerationEngine.execute(plan, { baseDir, overwrite: 'skip' });
```

`execute` first rejects duplicate relative paths. A dry run returns empty
`created` and `skipped` arrays and all resolved paths in `wouldCreate`; it does
not check whether targets exist or enforce an overwrite policy. It still runs
path containment, plan-collision and symbolic-link checks, so invalid output
paths fail in dry runs too. A real run checks
existence and applies `overwrite` (the default), `skip`, or `error`. The `error`
policy rejects an existing target before any writes start. Results use resolved
paths, and `created` includes overwritten files. Writes create parent directories
and run sequentially; a write failure can leave some artifacts on disk. Optional
`signal` and `onFile({ absolutePath, status, done, total })` support cancellation
and per-file reporting.

## Project and API-version helpers

`resolveOutputBase(outputPath, projectRoot?)` preserves absolute output paths;
otherwise it resolves against the explicit root, or Salesforce project discovery
when no root is supplied. Discovery failure propagates. `DEFAULT_OUTPUT_PATH` is
`generated-files`; callers choose whether to use it.

`resolveProjectApiVersion(projectRoot?)` reads `sourceApiVersion` and returns
`undefined` outside a Salesforce project. Other configuration errors propagate.
`resolveApiVersion({ explicit, conn, projectRoot })` uses a truthy explicit
version, then `conn.getApiVersion()`, then `resolveProjectApiVersion(projectRoot)`
when `projectRoot` is supplied (falling back if no project or `sourceApiVersion`
is present), then `DEFAULT_API_VERSION` (`60.0`). Generator use cases pass
`ctx?.projectRoot` when resolving the API version. Editor callers should always
pass an explicit root to the project helpers.

See the [error contract](../README.md#errors), [boundary decisions](design/0001-apx-core-boundaries.md),
and `test/aep/` for fixtures and contract tests.
