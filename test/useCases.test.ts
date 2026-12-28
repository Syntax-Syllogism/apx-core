/* eslint-disable no-await-in-loop -- These cases exercise sequential writes and cancellation against a shared temp directory. */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { expect } from 'chai';
import sinon from 'sinon';
import { z } from 'zod';
import {
  ApxError,
  commandDescriptors,
  useCases,
  uiHints,
  file,
  text,
  boolean,
  enumValue,
  checkCancelled,
  startProgress,
  endProgress,
  generate,
  generateSelector,
  generateDomain,
  generateService,
  generateUnitOfWork,
  generateSelectorMethod,
  generateSelectorFieldInjection,
  generateAction,
  generateCriteria,
  dead,
  planGeneration,
  applyGeneration,
  writeDeadCodeManifest,
  renderGenerationPlan,
  renderGenerationResult,
  renderDeadCodeReport,
  renderDeadCodeReportBlocks,
  describeError,
  type ProgressEvent,
  type DeadCodeResult,
} from '../src/index.js';
import { renderTable } from '../src/render/table.js';
import { stubConnection } from './helpers/stubConnection.js';

const failure = async (operation: Promise<unknown>, code: string): Promise<ApxError> => {
  try {
    await operation;
  } catch (error) {
    expect(error).to.be.instanceOf(ApxError);
    expect((error as ApxError).code).to.equal(code);
    return error as ApxError;
  }
  throw new Error(`Expected ${code}`);
};
const objectOptions = { sobject: 'Account', flavor: 'at4dx' } as const;
const processOptions = { sobject: 'Account', className: 'Example', order: '10.1' };

describe('command use cases', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'apx-use-case-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('registers all ten commands, with UI hints on every option and verified org requirements', () => {
    expect(Object.keys(useCases)).to.have.length(10);
    expect(commandDescriptors.map(({ cliId }) => cliId)).to.deep.equal([
      'apx:generate',
      'apx:generate:selector',
      'apx:generate:domain',
      'apx:generate:service',
      'apx:generate:unitofwork',
      'apx:generate:selector:method',
      'apx:generate:selector:field-injection',
      'apx:generate:action',
      'apx:generate:criteria',
      'apx:dead',
    ]);
    expect(commandDescriptors.map(({ requiresOrg }) => requiresOrg)).to.deep.equal([
      'required',
      'required',
      'required',
      'optional',
      'required',
      'none',
      'none',
      'none',
      'none',
      'required',
    ]);
    for (const descriptor of commandDescriptors) {
      expect(descriptor.destructive).to.equal(false);
      expect(descriptor.manualStepsInResult).to.equal(descriptor.id === 'generate-unitofwork' ? true : undefined);
      expect(Object.keys(uiHints(descriptor.optionsSchema)).sort()).to.deep.equal(
        Object.keys(descriptor.optionsSchema.shape).sort()
      );
      expect(uiHints(descriptor.optionsSchema).outputPath.kind).to.equal('folder');
      expect(descriptor.optionsSchema.shape).not.to.have.keys('interactive', 'dryRun');
    }
    expect(generateUnitOfWork.descriptor.manualStepsInResult).to.equal(true);
    expect(uiHints(dead.descriptor.optionsSchema).deadOnly.dependsOn).to.equal('destructiveManifest');
    expect(uiHints(generateSelectorFieldInjection.descriptor.optionsSchema).fields.kind).to.equal('multiString');
    expect(uiHints(z.string())).to.deep.equal({});
    expect(
      uiHints(
        z.object({
          noHint: z.string(),
          nested: text('Nested').optional().default('ok'),
          f: file('Data'),
          b: boolean('Yes'),
          e: enumValue(['a', 'b'], 'Choice'),
        })
      )
    ).to.deep.equal({
      nested: { kind: 'string', label: 'Nested' },
      f: { kind: 'file', label: 'Data', fileFilter: 'json' },
      b: { kind: 'boolean', label: 'Yes' },
      e: { kind: 'enum', label: 'Choice' },
    });
  });

  it('preserves validation text, defaults and the absence of a default flavor', () => {
    for (const command of [generateAction, generateCriteria]) {
      const schema = command.descriptor.optionsSchema;
      const invalid = schema.safeParse({ ...processOptions, order: '-1' });
      expect(invalid.success).to.equal(false);
      if (!invalid.success)
        expect(describeError(invalid.error).title).to.equal(
          '`--order` must be a decimal-like value such as `10.1` or `10.2`.'
        );
      const longName = schema.safeParse({ ...processOptions, className: 'X'.repeat(41) });
      if (longName.success) throw new Error('Expected name validation');
      expect(describeError(longName.error).title).to.equal(
        `The generated binding developer name \`${'X'.repeat(41)}\` is longer than the 40-character Salesforce limit.`
      );
      expect(longName.error.issues[0].path).to.deep.equal(['className']);
      const longProcess = schema.safeParse({ ...processOptions, processName: 'X'.repeat(40) });
      if (longProcess.success) throw new Error('Expected processName validation');
      expect(longProcess.error.issues[0].path).to.deep.equal(['processName']);
      expect(schema.parse({ sobject: 'Account', className: 'Example' })).to.include({
        order: '10.1',
        triggerOperation: 'Before_Insert',
        outputPath: 'generated-files',
      });
    }
    const injection = generateSelectorFieldInjection.descriptor.optionsSchema;
    const empty = injection.safeParse({ sobject: 'Account', fields: [] });
    if (empty.success) throw new Error('Expected fields validation');
    expect(describeError(empty.error).title).to.equal('At least one field must be provided in --fields.');
    const longFieldset = injection.safeParse({
      sobject: 'Account',
      fields: ['Name'],
      fieldsetName: ` ${'X'.repeat(41)} `,
    });
    if (longFieldset.success) throw new Error('Expected fieldset validation');
    expect(describeError(longFieldset.error).title).to.equal(
      `The generated field set name \`${'X'.repeat(41)}\` is longer than the 40-character Salesforce limit.`
    );
    expect(injection.parse({ sobject: 'Account', fields: [' Name '], fieldsetName: '  ' }).fields).to.deep.equal([
      'Name',
    ]);
    expect(injection.safeParse({ sobject: 'Account', fields: [' '] }).success).to.equal(false);
    expect(generateSelector.descriptor.optionsSchema.safeParse({ sobject: 'Account' }).success).to.equal(false);
    expect(
      generateSelector.descriptor.optionsSchema.safeParse({ ...objectOptions, flavor: 'unknown' }).success
    ).to.equal(false);
    expect(generateUnitOfWork.descriptor.optionsSchema.parse(objectOptions).bindingSequence).to.equal('1000.0');
    for (const [options, message] of [
      [{}, 'Specify --classes.'],
      [{ destructiveManifest: true }, '--destructive-manifest requires --classes.'],
    ] as const) {
      const invalid = dead.descriptor.optionsSchema.safeParse(options);
      if (invalid.success) throw new Error('Expected dead validation');
      expect(describeError(invalid.error).title).to.equal(message);
    }
    // --dead-only without --destructive-manifest is accepted and has no effect, as in the pre-extraction plugin.
    const deadDefaults = dead.descriptor.optionsSchema.parse({ classes: true, deadOnly: true });
    expect(deadDefaults).to.include({
      deadOnly: true,
      destructiveManifest: false,
      includeRisky: false,
    });
    expect(deadDefaults.includeEntryInterfaces).to.deep.equal([]);
    expect(deadDefaults.excludeEntryInterfaces).to.deep.equal([]);
    const configuredDead = dead.descriptor.optionsSchema.parse({
      classes: true,
      includeRisky: true,
      includeEntryInterfaces: [' Custom.PluginHandler '],
      excludeEntryInterfaces: [' Auth.SamlJitHandler '],
    });
    expect(configuredDead.includeRisky).to.equal(true);
    expect(configuredDead.includeEntryInterfaces).to.deep.equal(['Custom.PluginHandler']);
    expect(configuredDead.excludeEntryInterfaces).to.deep.equal(['Auth.SamlJitHandler']);
    expect(dead.descriptor.optionsSchema.safeParse({ classes: true, includeEntryInterfaces: [' '] }).success).to.equal(
      false
    );
    expect(dead.descriptor.optionsSchema.safeParse({ classes: true, excludeEntryInterfaces: [' '] }).success).to.equal(
      false
    );
  });

  it('requires connections before org queries and rejects an empty aggregate', async () => {
    const commands = [generate, generateSelector, generateDomain, generateUnitOfWork];
    for (const command of commands) {
      // All schemas accept this aggregate superset and remove unused keys.
      const options = command.descriptor.optionsSchema.parse({ ...objectOptions, selector: true });
      await failure(command.plan(undefined, options, { projectRoot: root }), 'org-required');
    }
    await failure(dead.run(undefined, dead.descriptor.optionsSchema.parse({ classes: true })), 'org-required');
    const stub = stubConnection();
    const error = await failure(
      generate.plan(stub.conn, {
        ...generate.descriptor.optionsSchema.parse({ ...objectOptions, selector: true }),
        selector: false,
      }),
      'nothing-selected'
    );
    expect(error.message).to.equal('Select at least one artifact group: --selector, --domain, or --unit-of-work.');
    expect(stub.describeSObject.called).to.equal(false);
  });

  it('plans and applies all nine generators against an explicit project root', async () => {
    const stub = stubConnection();
    const plans = [
      generate.plan(
        stub.conn,
        generate.descriptor.optionsSchema.parse({ ...objectOptions, selector: true, domain: true, unitOfWork: true }),
        { projectRoot: root }
      ),
      generateSelector.plan(stub.conn, generateSelector.descriptor.optionsSchema.parse(objectOptions), {
        projectRoot: root,
      }),
      generateDomain.plan(stub.conn, generateDomain.descriptor.optionsSchema.parse(objectOptions), {
        projectRoot: root,
      }),
      generateUnitOfWork.plan(stub.conn, generateUnitOfWork.descriptor.optionsSchema.parse(objectOptions), {
        projectRoot: root,
      }),
      generateService.plan(
        undefined,
        generateService.descriptor.optionsSchema.parse({ serviceBasename: 'Billing', flavor: 'fflib' }),
        { projectRoot: root }
      ),
      generateSelectorMethod.plan(
        undefined,
        generateSelectorMethod.descriptor.optionsSchema.parse({
          ...processOptions,
          sobjectSelectorClassName: 'AccountsSelector',
        }),
        { projectRoot: root }
      ),
      generateSelectorFieldInjection.plan(
        undefined,
        generateSelectorFieldInjection.descriptor.optionsSchema.parse({ sobject: 'Account', fields: ['Name'] }),
        { projectRoot: root }
      ),
      generateAction.plan(undefined, generateAction.descriptor.optionsSchema.parse(processOptions), {
        projectRoot: root,
      }),
      generateCriteria.plan(undefined, generateCriteria.descriptor.optionsSchema.parse(processOptions), {
        projectRoot: root,
      }),
    ];
    const previews = await Promise.all(plans);
    expect(previews.map(({ files }) => files.length)).to.deep.equal([17, 7, 9, 1, 10, 4, 2, 5, 5]);
    for (const preview of previews) {
      expect(preview.baseDir).to.equal(join(root, 'generated-files'));
      expect(preview.files.every((f) => f.status === 'new')).to.equal(true);
      const outcome = await useCases[preview.commandId as Exclude<keyof typeof useCases, 'dead'>].apply(
        undefined,
        preview
      );
      expect(outcome.created).to.deep.equal(preview.files.map((f) => f.absolutePath));
      expect(await readFile(preview.files[0].absolutePath, 'utf8')).to.equal(preview.files[0].content);
    }
  });

  it('reports mixed status and honors skip/overwrite, including files appearing or disappearing after plan', async () => {
    const command = generateService;
    const options = command.descriptor.optionsSchema.parse({ serviceBasename: 'Billing', flavor: 'at4dx' });
    const preview = await command.plan(undefined, options, { projectRoot: root });
    await mkdir(dirname(preview.files[0].absolutePath), { recursive: true });
    await writeFile(preview.files[0].absolutePath, 'keep');
    const mixed = await command.plan(undefined, options, { projectRoot: root });
    expect(mixed.files.map((f) => f.status)).to.deep.equal(['exists', ...preview.files.slice(1).map(() => 'new')]);
    await writeFile(mixed.files[1].absolutePath, 'appeared');
    const events: ProgressEvent[] = [];
    const skipped = await command.apply(undefined, mixed, {
      overwrite: 'skip',
      onProgress: (event) => events.push(event),
    });
    expect(skipped.skipped).to.deep.equal(mixed.files.slice(0, 2).map((f) => f.absolutePath));
    expect(await readFile(mixed.files[0].absolutePath, 'utf8')).to.equal('keep');
    expect(await readFile(mixed.files[1].absolutePath, 'utf8')).to.equal('appeared');
    expect(events).to.deep.equal(
      mixed.files.map((_f, index) => ({ phase: 'write', done: index + 1, total: mixed.files.length }))
    );
    await rm(mixed.files[0].absolutePath);
    const overwritten = await command.apply(undefined, mixed, { overwrite: 'overwrite' });
    expect(overwritten.created).to.have.length(mixed.files.length);
    expect(await readFile(mixed.files[0].absolutePath, 'utf8')).to.equal(mixed.files[0].content);
  });

  it('rejects duplicate paths at preview time, before any filesystem writes', async () => {
    const artifact = { id: 'selectorClass' as const, relativePath: 'same.cls', content: 'x' };
    await failure(planGeneration({ artifacts: [artifact, artifact] }, root, 'duplicate'), 'duplicate-path');
  });

  it('throws cancelled with the completed file list and checks after the last callback', async () => {
    const preview = await generateService.plan(
      undefined,
      generateService.descriptor.optionsSchema.parse({ serviceBasename: 'Billing', flavor: 'at4dx' }),
      { projectRoot: root }
    );
    const controller = new AbortController();
    const error = await failure(
      applyGeneration(preview, { signal: controller.signal, onProgress: () => controller.abort() }),
      'cancelled'
    );
    expect(error.data).to.deep.equal({ created: [preview.files[0].absolutePath] });
    expect(await readFile(preview.files[0].absolutePath, 'utf8')).to.equal(preview.files[0].content);
    try {
      await readFile(preview.files[1].absolutePath);
      throw new Error('Unexpected write');
    } catch (cause) {
      expect((cause as NodeJS.ErrnoException).code).to.equal('ENOENT');
    }
    await failure(applyGeneration({ ...preview, files: [] }, { signal: controller.signal }), 'cancelled');
    const last = new AbortController();
    await failure(
      applyGeneration(
        { ...preview, files: preview.files.slice(0, 1) },
        { signal: last.signal, onProgress: () => last.abort() }
      ),
      'cancelled'
    );
    await failure(
      generateService.plan(
        undefined,
        generateService.descriptor.optionsSchema.parse({ serviceBasename: 'Billing', flavor: 'at4dx' }),
        { signal: controller.signal, projectRoot: root }
      ),
      'cancelled'
    );
    expect(() => checkCancelled({ signal: controller.signal })).to.throw('Operation cancelled.');
    startProgress();
    endProgress();
  });

  it('returns fflib manual steps without creating files, including aggregate generation', async () => {
    const stub = stubConnection();
    for (const command of [generateUnitOfWork, generate]) {
      const parsed = command.descriptor.optionsSchema.parse({ sobject: 'Account', flavor: 'fflib', unitOfWork: true });
      const preview = await command.plan(stub.conn, parsed, { projectRoot: root });
      expect(preview.files).to.deep.equal([]);
      expect(preview.manualSteps).to.deep.equal([
        'Please add the following binding to Application.cls (fflib_Application.UnitOfWorkFactory entry):',
        'Account.SObjectType',
      ]);
      // eslint-disable-next-line prefer-spread -- apply is a use-case method, not Function.apply.
      expect(await command.apply(undefined, preview)).to.deep.equal({
        baseDir: preview.baseDir,
        created: [],
        skipped: [],
        manualSteps: preview.manualSteps,
      });
    }
  });

  it('uses optional service connections only for API version, and ignores connections for org-free commands', async () => {
    const stub = stubConnection();
    const options = generateService.descriptor.optionsSchema.parse({
      serviceBasename: 'Billing',
      flavor: 'at4dx',
      outputPath: root,
    });
    const preview = await generateService.plan(stub.conn, options);
    expect(preview.files.find((f) => f.artifactId === 'apexClassMeta')?.content).to.contain(
      '<apiVersion>62.0</apiVersion>'
    );
    const explicit = await generateService.plan(stub.conn, { ...options, apiVersion: '61.0' });
    expect(explicit.files.find((f) => f.artifactId === 'apexClassMeta')?.content).to.contain(
      '<apiVersion>61.0</apiVersion>'
    );
    const noOrg = await generateAction.plan(
      stub.conn,
      generateAction.descriptor.optionsSchema.parse({ ...processOptions, outputPath: root })
    );
    expect(noOrg.files.find((f) => f.artifactId === 'apexClassMeta')?.content).to.contain(
      '<apiVersion>60.0</apiVersion>'
    );
    expect(stub.describeSObject.called).to.equal(false);
  });

  it('rejects unsafe generation names before querying the org', async () => {
    const stub = stubConnection();
    for (const sobject of ['../x', 'a/b', '/absolute', 'a\\b']) {
      await failure(
        generateSelector.plan(stub.conn, { ...objectOptions, sobject, outputPath: root }),
        'invalid-identifier'
      );
    }
    expect(stub.describeSObject.called).to.equal(false);
    expect(
      generateUnitOfWork.descriptor.optionsSchema.safeParse({ ...objectOptions, bindingSequence: 'oops' }).success
    ).to.equal(false);
    expect(
      generateSelector.descriptor.optionsSchema.safeParse({ ...objectOptions, apiVersion: '62.bad' }).success
    ).to.equal(false);

    for (const [command, options, kind, value, message] of [
      [
        generateSelector,
        { ...objectOptions, prefix: 'ax_', outputPath: root },
        'prefix',
        'ax_',
        'Invalid Prefix: "ax_".',
      ],
      [
        generateService,
        { serviceBasename: 'Foo__Bar', flavor: 'at4dx', outputPath: root },
        'serviceBasename',
        'Foo__Bar',
        'Invalid Service basename: "Foo__Bar".',
      ],
      [
        generateService,
        { serviceBasename: 'Foo_', flavor: 'at4dx', outputPath: root },
        'serviceBasename',
        'Foo_',
        'Invalid Service basename: "Foo_".',
      ],
      [
        generateAction,
        { sobject: 'Account', className: 'X'.repeat(41), processName: '   ', order: '10.1', outputPath: root },
        'className',
        'X'.repeat(41),
        `The generated binding developer name \`${'X'.repeat(41)}\` is longer than the 40-character Salesforce limit.`,
      ],
      [
        generateAction,
        { sobject: 'Account', className: 'Example', processName: 'P'.repeat(40), order: '10.1', outputPath: root },
        'processName',
        'P'.repeat(40),
        `The generated binding developer name \`${'P'.repeat(
          40
        )}10_1Action\` is longer than the 40-character Salesforce limit.`,
      ],
      [
        generateCriteria,
        { sobject: 'Account', className: 'X'.repeat(41), processName: '   ', order: '10.1', outputPath: root },
        'className',
        'X'.repeat(41),
        `The generated binding developer name \`${'X'.repeat(41)}\` is longer than the 40-character Salesforce limit.`,
      ],
      [
        generateCriteria,
        { sobject: 'Account', className: 'Example', processName: 'P'.repeat(40), order: '10.1', outputPath: root },
        'processName',
        'P'.repeat(40),
        `The generated binding developer name \`${'P'.repeat(
          40
        )}10_1Criteria\` is longer than the 40-character Salesforce limit.`,
      ],
    ] as const) {
      const error = await failure(
        command.plan(stub.conn, options as never, { projectRoot: root }),
        'invalid-identifier'
      );
      expect(error.data).to.deep.equal({ kind, value });
      expect(error.message).to.equal(message);
    }
  });

  it('allows domain and unit-of-work generation for 29-36 char plural bases while rejecting overlong selector tests', async () => {
    const pluralLength = 32;
    const apiName = `${'O'.repeat(pluralLength - 1)}s__c`;
    const stub = stubConnection();
    stub.describeSObject
      .withArgs(apiName)
      .resolves({ name: apiName, custom: true, fields: [{ name: 'Name', filterable: true }] });
    const ctx = { projectRoot: root };

    const domain = await generateDomain.plan(
      stub.conn,
      generateDomain.descriptor.optionsSchema.parse({ sobject: apiName, flavor: 'at4dx' }),
      ctx
    );
    expect(domain.files).to.have.length(9);

    const uow = await generateUnitOfWork.plan(
      stub.conn,
      generateUnitOfWork.descriptor.optionsSchema.parse({ sobject: apiName, flavor: 'at4dx' }),
      ctx
    );
    expect(uow.files).to.have.length(1);

    await failure(
      generateSelector.plan(
        stub.conn,
        generateSelector.descriptor.optionsSchema.parse({ sobject: apiName, flavor: 'at4dx' }),
        ctx
      ),
      'invalid-identifier'
    );
  });

  it('falls back to project sourceApiVersion in generator use cases without a connection version', async () => {
    await writeFile(
      join(root, 'sfdx-project.json'),
      JSON.stringify({ packageDirectories: [], namespace: '', sourceApiVersion: '63.0' })
    );
    const ctx = { projectRoot: root };
    const service = await generateService.plan(
      undefined,
      generateService.descriptor.optionsSchema.parse({ serviceBasename: 'Billing', flavor: 'at4dx' }),
      ctx
    );
    const method = await generateSelectorMethod.plan(
      undefined,
      generateSelectorMethod.descriptor.optionsSchema.parse({
        ...processOptions,
        sobjectSelectorClassName: 'AccountsSelector',
      }),
      ctx
    );
    const action = await generateAction.plan(
      undefined,
      generateAction.descriptor.optionsSchema.parse(processOptions),
      ctx
    );
    const criteria = await generateCriteria.plan(
      undefined,
      generateCriteria.descriptor.optionsSchema.parse(processOptions),
      ctx
    );
    for (const preview of [service, method, action, criteria]) {
      expect(preview.files.find((f) => f.artifactId === 'apexClassMeta')?.content).to.contain(
        '<apiVersion>63.0</apiVersion>'
      );
    }
  });

  it('follows binding query pages and fails closed when a page is missing', async () => {
    const stub = stubConnection();
    stub.query.withArgs(sinon.match(/ServiceBinding/)).resolves({
      totalSize: 1,
      done: false,
      nextRecordsUrl: '/query/next',
      records: [],
    });
    stub.queryMore.withArgs('/query/next').resolves({
      totalSize: 1,
      done: true,
      // eslint-disable-next-line camelcase -- The binding query returns Salesforce API field names.
      records: [{ DeveloperName: 'Config', To__c: 'Unused' }],
    });
    const options = dead.descriptor.optionsSchema.parse({ classes: true, destructiveManifest: true });
    const result = await dead.run(stub.conn, options);
    expect(result.manifest?.members).to.deep.equal([]);
    expect(result.suppressed[0].reason).to.include('bound:');
    stub.queryMore.withArgs('/query/next').resolves({ totalSize: 1, done: true, records: [] });
    await failure(dead.run(stub.conn, options), 'incomplete-query');
  });

  it('retains a class with capped dependency data and reports a typed warning', async () => {
    const stub = stubConnection();
    stub.autoFetchQuery.withArgs(sinon.match(/MetadataComponentDependency/)).resolves({
      done: true,
      totalSize: 2000,
      records: Array.from({ length: 2000 }, () => ({ MetadataComponentId: '01p1', RefMetadataComponentId: '01p1' })),
    });
    const options = dead.descriptor.optionsSchema.parse({ classes: true, destructiveManifest: true });
    const result = await dead.run(stub.conn, options);
    expect(result.incompleteDependencyTargets).to.deep.equal(['01p1']);
    expect(result.retained[0]).to.include({ name: 'Unused', reason: 'incomplete dependency query' });
    expect(result.manifest?.members).to.deep.equal([]);
    const blocks = renderDeadCodeReportBlocks(result);
    expect(blocks).to.deep.include({
      kind: 'warning',
      key: 'warn.incompleteDependencies',
      text: 'Incomplete dependency data. Retained classes: Unused.',
    });
    expect(blocks.find(({ kind }) => kind === 'summary')?.text).to.contain('1 retained');
  });

  it('runs dead analysis without writing and writes the returned manifest separately', async () => {
    const stub = stubConnection();
    const events: ProgressEvent[] = [];
    const options = dead.descriptor.optionsSchema.parse({ classes: true, destructiveManifest: true });
    const result = await dead.run(stub.conn, options, { onProgress: (event) => events.push(event), projectRoot: root });
    expect(events.map((e) => e.phase)).to.deep.equal(['inventory', 'bindings', 'dependencies', 'classify', 'manifest']);
    expect(result.dead.map((f) => f.name)).to.deep.equal(['Unused']);
    expect(result).not.to.have.property('manifestDir');
    expect(result.manifest?.members).to.deep.equal(['Unused']);
    expect(result.manifest?.destructiveChangesXml).to.contain('<version>62.0</version>');
    const dry = await writeDeadCodeManifest(result, root, { dryRun: true });
    expect(dry.wouldWrite).to.deep.equal([
      join(root, 'dead-code', 'destructiveChanges.xml'),
      join(root, 'dead-code', 'package.xml'),
    ]);
    const written = await writeDeadCodeManifest(result, root);
    expect(written.manifestFiles).to.deep.equal(dry.wouldWrite);
    expect(await readFile(written.manifestFiles?.[0] ?? '', 'utf8')).to.equal(result.manifest?.destructiveChangesXml);
    expect(await readFile(written.manifestFiles?.[1] ?? '', 'utf8')).to.equal(result.manifest?.packageXml);
    const ignored = await dead.run(stub.conn, { ...options, ignore: ['Unused'] });
    expect(ignored.manifest?.members).to.deep.equal([]);
    const stale = await writeDeadCodeManifest(ignored, root);
    expect(stale).to.deep.equal({ staleFiles: written.manifestFiles });
    expect(await readFile(stale.staleFiles?.[0] ?? '', 'utf8')).to.equal(result.manifest?.destructiveChangesXml);
    expect(renderDeadCodeReportBlocks({ ...ignored, ...stale })).to.deep.include({
      kind: 'warning',
      key: 'warn.staleFiles',
      text: `No manifest was written. Earlier manifest files still exist:\n${stale.staleFiles?.join('\n')}`,
    });
    const withoutManifest = await dead.run(stub.conn, { ...options, destructiveManifest: false });
    expect(withoutManifest).not.to.have.property('manifest');
    expect(await writeDeadCodeManifest(withoutManifest, root)).to.deep.equal({});
    const deadOnlyWithoutManifest = await dead.run(stub.conn, {
      ...options,
      destructiveManifest: false,
      deadOnly: true,
    });
    expect(deadOnlyWithoutManifest).to.deep.equal(withoutManifest);
    const deadOnly = await dead.run(stub.conn, { ...options, deadOnly: true, apiVersion: '61.0' });
    expect(deadOnly.manifest?.destructiveChangesXml).to.contain('<version>61.0</version>');
  });

  it('returns excluded manifest members from dead.run and reports them from the snapshot', async () => {
    const stub = stubConnection();
    const emptyTable = {
      tableDeclaration: { annotations: [], modifiers: ['public'] },
      methods: [],
      interfaces: [],
      parentClass: '',
      innerClasses: [],
    };
    const testTable = {
      tableDeclaration: { annotations: [{ name: 'IsTest' }], modifiers: ['public'] },
      methods: [],
      interfaces: [],
      parentClass: '',
      innerClasses: [],
    };
    stub.autoFetchQuery.callsFake(async (soql: string) => {
      if (soql.includes('NamespacePrefix'))
        return {
          done: true,
          totalSize: 3,
          records: [
            { Id: '01p1', Name: 'DeadLeaf' },
            { Id: '01p2', Name: 'TestOnlySubject' },
            { Id: '01p3', Name: 'TestOnlySubjectTest' },
          ],
        };
      if (soql.includes('SymbolTable'))
        return {
          done: true,
          totalSize: 3,
          records: [
            { Id: '01p1', SymbolTable: emptyTable },
            { Id: '01p2', SymbolTable: emptyTable },
            { Id: '01p3', SymbolTable: testTable },
          ],
        };
      if (soql.includes('MetadataComponentDependency'))
        return {
          done: true,
          totalSize: 2,
          records: [
            {
              MetadataComponentId: '01p2',
              MetadataComponentName: 'TestOnlySubject',
              MetadataComponentType: 'ApexClass',
              RefMetadataComponentId: '01p1',
              RefMetadataComponentName: 'DeadLeaf',
              RefMetadataComponentType: 'ApexClass',
            },
            {
              MetadataComponentId: '01p3',
              MetadataComponentName: 'TestOnlySubjectTest',
              MetadataComponentType: 'ApexClass',
              RefMetadataComponentId: '01p2',
              RefMetadataComponentName: 'TestOnlySubject',
              RefMetadataComponentType: 'ApexClass',
            },
          ],
        };
      return { done: true, totalSize: 0, records: [] };
    });
    const result = await dead.run(
      stub.conn,
      dead.descriptor.optionsSchema.parse({ classes: true, destructiveManifest: true, deadOnly: true })
    );
    expect(result.dead.map(({ name }) => name)).to.deep.equal(['DeadLeaf']);
    expect(result.manifest?.members).to.deep.equal([]);
    expect(result.manifest?.excluded).to.deep.equal([
      {
        name: 'DeadLeaf',
        reason: 'referrer',
        blockedBy: [{ id: '01p2', name: 'TestOnlySubject', type: 'ApexClass' }],
      },
    ]);
    const report = renderDeadCodeReport(result, { manifestDir: '/project/dead-code', dryRun: true, deadOnly: false });
    expect(report).to.contain('Would write a destructive manifest for 0 classes to /project/dead-code');
    expect(report).to.contain('Warning: 1 class(es) were excluded from the destructive manifest');
    expect(report).to.contain('EXCLUDED FROM MANIFEST');
    expect(report).to.contain('DeadLeaf');
    expect(report).to.contain('TestOnlySubject');
  });

  it('defaults dead concurrency to four and accepts only positive integers', () => {
    const parse = (input: Record<string, unknown>) =>
      dead.descriptor.optionsSchema.safeParse({ classes: true, ...input });
    expect(dead.descriptor.optionsSchema.parse({ classes: true }).concurrency).to.equal(4);
    expect(dead.descriptor.optionsSchema.parse({ classes: true, concurrency: 6 }).concurrency).to.equal(6);
    // String-collecting front ends send text.
    expect(dead.descriptor.optionsSchema.parse({ classes: true, concurrency: '2' }).concurrency).to.equal(2);
    for (const concurrency of [0, -1, 1.5, '', 'many', true, false, null, [4], ['4'], []]) {
      expect(parse({ concurrency }).success, JSON.stringify(concurrency)).to.equal(false);
    }
  });

  it('flows the configured concurrency through dead.run to both fetchers', async () => {
    const stub = stubConnection();
    const rows = Array.from({ length: 1400 }, (_, index) => ({ Id: `01p${index}`, Name: `Class${index}` }));
    const inFlight = { SymbolTable: 0, MetadataComponentDependency: 0 };
    const peak = { ...inFlight };
    stub.autoFetchQuery.callsFake(async (soql: string) => {
      const kind = (['SymbolTable', 'MetadataComponentDependency'] as const).find((name) => soql.includes(name));
      if (!kind) return { done: true, totalSize: rows.length, records: rows };
      inFlight[kind] += 1;
      peak[kind] = Math.max(peak[kind], inFlight[kind]);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight[kind] -= 1;
      return { done: true, totalSize: 0, records: [] };
    });
    await dead.run(stub.conn, dead.descriptor.optionsSchema.parse({ classes: true, concurrency: 2 }));
    expect(peak).to.deep.equal({ SymbolTable: 2, MetadataComponentDependency: 2 });
  });

  it('flows entry-interface config and includeRisky through dead.run', async () => {
    const stub = stubConnection();
    const withInterfaces = (interfaces: string[]) => {
      stub.autoFetchQuery.withArgs(sinon.match(/SymbolTable/)).resolves({
        done: true,
        totalSize: 1,
        records: [
          {
            Id: '01p1',
            SymbolTable: {
              tableDeclaration: { annotations: [], modifiers: ['public'] },
              methods: [],
              interfaces,
              parentClass: '',
              innerClasses: [],
            },
          },
        ],
      });
    };
    const options = (input: Record<string, unknown>) =>
      dead.descriptor.optionsSchema.parse({ classes: true, ...input });

    withInterfaces(['Auth.SamlJitHandler']);
    const defaultEntry = await dead.run(stub.conn, options({}));
    expect(defaultEntry.suppressed[0]).to.include({
      name: 'Unused',
      reason: 'implements Auth.SamlJitHandler',
    });
    expect(defaultEntry.dead).to.deep.equal([]);

    const excludedEntry = await dead.run(
      stub.conn,
      options({ excludeEntryInterfaces: [' auth.samljithandler<Account> '] })
    );
    expect(excludedEntry.dead.map(({ name }) => name)).to.deep.equal(['Unused']);

    withInterfaces(['Custom.PluginHandler']);
    const includedEntry = await dead.run(
      stub.conn,
      options({ includeEntryInterfaces: [' custom.pluginhandler<Account> '] })
    );
    expect(includedEntry.suppressed[0]).to.include({
      name: 'Unused',
      reason: 'implements Custom.PluginHandler',
    });

    withInterfaces(['IAccountService']);
    const risky = await dead.run(stub.conn, options({ destructiveManifest: true }));
    expect(risky.dead[0]).to.include({ name: 'Unused', risk: 'di' });
    expect(risky.manifest?.members).to.deep.equal([]);
    expect(risky.manifest?.excluded).to.deep.equal([{ name: 'Unused', reason: 'di-risk', blockedBy: [] }]);

    const optedIn = await dead.run(stub.conn, options({ destructiveManifest: true, includeRisky: true }));
    expect(optedIn.manifest?.members).to.deep.equal(['Unused']);
    expect(optedIn.manifest?.excluded).to.deep.equal([]);
  });

  it('checks cancellation between every dead phase, preventing subsequent queries', async () => {
    for (const phase of ['inventory', 'bindings', 'dependencies', 'classify', 'manifest']) {
      const controller = new AbortController();
      const stub = stubConnection();
      const seen: string[] = [];
      await failure(
        dead.run(stub.conn, dead.descriptor.optionsSchema.parse({ classes: true, destructiveManifest: true }), {
          signal: controller.signal,
          onProgress: (event) => {
            seen.push(event.phase);
            if (event.phase === phase) controller.abort();
          },
        }),
        'cancelled'
      );
      expect(seen[seen.length - 1]).to.equal(phase);
      if (phase === 'inventory') expect(stub.autoFetchQuery.called).to.equal(false);
      if (phase === 'bindings') expect(stub.query.called).to.equal(false);
    }
  });

  it('passes consistent order values and builds expected artifacts through generator use cases', async () => {
    const stub = stubConnection();
    const ctx = { projectRoot: root };
    const action = await generateAction.plan(
      undefined,
      generateAction.descriptor.optionsSchema.parse({
        sobject: 'Account',
        className: 'DefaultAccountSloganBasedOnNameAction',
        processName: 'FishCompanySlogans',
        order: '10.20',
      }),
      ctx
    );
    const actionBinding = action.files.find((f) => f.artifactId === 'domainProcessBinding');
    expect(actionBinding?.relativePath).to.equal(
      'main/schema/custommetadata/applicationFactoryBindings/domainProcessBindings/DomainProcessBinding.FishCompanySlogans10_20Action.md-meta.xml'
    );
    expect(actionBinding?.content).to.contain('<value xsi:type="xsd:double">10.20</value>');

    const criteria = await generateCriteria.plan(
      undefined,
      generateCriteria.descriptor.optionsSchema.parse({
        sobject: 'Account',
        className: 'AccountNameContainsFishCriteria',
        processName: 'FishCompanySlogans',
        order: '10.10',
      }),
      ctx
    );
    const criteriaBinding = criteria.files.find((f) => f.artifactId === 'domainProcessBinding');
    expect(criteriaBinding?.relativePath).to.equal(
      'main/schema/custommetadata/applicationFactoryBindings/domainProcessBindings/DomainProcessBinding.FishCompanySlogans10_10Criteria.md-meta.xml'
    );
    expect(criteriaBinding?.content).to.contain('<value xsi:type="xsd:double">10.10</value>');

    const domain = await generateDomain.plan(
      stub.conn,
      generateDomain.descriptor.optionsSchema.parse({ sobject: 'Property__c', flavor: 'at4dx' }),
      ctx
    );
    expect(domain.files.map((f) => f.relativePath)).to.include(
      'main/schema/custommetadata/applicationFactoryBindings/domainBindings/ApplicationFactory_DomainBinding.Property.md-meta.xml'
    );
    expect(domain.files.find((f) => f.artifactId === 'domainTrigger')?.relativePath).to.match(/Properties\.trigger$/);

    const selector = await generateSelector.plan(
      stub.conn,
      generateSelector.descriptor.optionsSchema.parse({ sobject: 'Account', flavor: 'fflib' }),
      ctx
    );
    expect(selector.files.find((f) => f.artifactId === 'selectorClass')?.relativePath).to.match(
      /AccountsSelector\.cls$/
    );

    const service = await generateService.plan(
      undefined,
      generateService.descriptor.optionsSchema.parse({ serviceBasename: 'LimitMonitors', flavor: 'at4dx' }),
      ctx
    );
    expect(service.files.find((f) => f.artifactId === 'serviceInterface')?.relativePath).to.match(
      /ILimitMonitorsService\.cls$/
    );

    const method = await generateSelectorMethod.plan(
      undefined,
      generateSelectorMethod.descriptor.optionsSchema.parse({
        sobject: 'Account',
        className: 'SelectBySloganMethod',
        sobjectSelectorClassName: 'AccountsSelector',
      }),
      ctx
    );
    expect(method.files.find((f) => f.artifactId === 'selectorMethodClass')?.relativePath).to.match(
      /SelectBySloganMethod\.cls$/
    );

    const fieldInjection = await generateSelectorFieldInjection.plan(
      undefined,
      generateSelectorFieldInjection.descriptor.optionsSchema.parse({
        sobject: 'Account',
        fields: ['Name', 'Industry'],
      }),
      ctx
    );
    expect(fieldInjection.files.map((f) => f.artifactId)).to.deep.equal([
      'selectorInclusionFieldSet',
      'selectorConfigFieldSetInclusionBinding',
    ]);
  });

  it('renders generation previews, existing CLI summaries and errors as pure strings', async () => {
    const preview = await generateService.plan(
      undefined,
      generateService.descriptor.optionsSchema.parse({ serviceBasename: 'Billing', flavor: 'fflib' }),
      { projectRoot: root }
    );
    expect(
      renderGenerationPlan({
        ...preview,
        files: preview.files.slice(0, 2).map((f, index) => ({ ...f, status: index === 0 ? 'new' : 'exists' })),
        manualSteps: ['Add binding', 'Account.SObjectType'],
      })
    ).to.deep.equal([
      'NEW  main/classes/services/BillingService.cls',
      'OVERWRITE  main/classes/services/BillingService.cls-meta.xml',
      'Add binding',
      '    Account.SObjectType',
    ]);
    const outcome = { baseDir: root, created: ['a'], skipped: ['b'] };
    expect(renderGenerationResult(outcome)).to.deep.equal(['Generated 1 files (1 skipped).']);
    expect(renderGenerationResult({ ...outcome, wouldCreate: ['a', 'b'] }, { commandId: 'generate' })).to.deep.equal([
      'Dry-run planned 2 files.',
    ]);
    expect(
      renderGenerationResult(
        { ...outcome, manualSteps: ['Add binding', 'Account.SObjectType'] },
        { commandId: 'generate-unitofwork' }
      )
    ).to.deep.equal(['Add binding', '    Account.SObjectType']);
    expect(
      renderGenerationResult(
        { ...outcome, manualSteps: ['Add binding', 'Account.SObjectType'] },
        { manualStepsInResult: true }
      )
    ).to.deep.equal(['Add binding', '    Account.SObjectType']);
    expect(renderGenerationResult(outcome, { manualStepsInResult: true })).to.deep.equal([
      'Generated 1 files (1 skipped).',
    ]);
    expect(
      renderGenerationResult(
        { ...outcome, manualSteps: ['Add binding', 'Account.SObjectType'] },
        { commandId: 'generate-unitofwork', manualStepsInResult: false }
      )
    ).to.deep.equal(['Add binding', '    Account.SObjectType', 'Generated 1 files (1 skipped).']);
    expect(renderGenerationResult(outcome, { commandId: 'generate-action' })[1]).to.contain(
      'ExecuteAsynchronous__c=false'
    );
    expect(renderGenerationResult(outcome, { commandId: 'generate-criteria' })[1]).to.contain(
      'ProcessContext__c=TriggerExecution'
    );
    expect(renderGenerationResult(outcome, { commandId: 'generate-selector-field-injection' })[1]).to.contain(
      'IsActive__c=true'
    );
    expect(describeError(new ApxError('cancelled', 'Operation cancelled.'))).to.deep.equal({
      title: 'Operation cancelled.',
    });
    expect(describeError(new Error('Other'))).to.deep.equal({ title: 'Other' });
    expect(describeError('Other')).to.deep.equal({ title: 'Other' });
    const invalid = z.object({ a: z.string(), b: z.string() }).safeParse({ a: 1, b: 2 });
    if (invalid.success) throw new Error('Expected invalid options');
    expect(describeError(invalid.error).detail).to.equal(invalid.error.issues[1].message);
    expect(renderTable(['A', 'B'], [{ A: 'x' }])).to.equal(
      ['┌───┬───┐', '│ A │ B │', '├───┼───┤', '│ x │   │', '└───┴───┘'].join('\n')
    );
  });

  it('renders a dead report and manifest preview without modifying the result', async () => {
    const result = await dead.run(
      stubConnection().conn,
      dead.descriptor.optionsSchema.parse({ classes: true, destructiveManifest: true })
    );
    const before = JSON.stringify(result);
    const report = renderDeadCodeReport(result);
    expect(report).to.contain('DEAD\n┌───────┬');
    expect(report).to.contain('Scanned 1 classes over 1 round(s): 1 dead, 0 test-only, 0 retained, 0 suppressed.');
    const preview = renderDeadCodeReport(result, { manifestDir: '/project/dead-code', dryRun: true, deadOnly: true });
    expect(preview).to.contain('Would write a destructive manifest for 1 classes to /project/dead-code');
    const written = renderDeadCodeReport(
      { ...result, manifestDir: '/project/dead-code', manifestFiles: ['a', 'b'] },
      { username: 'test@example.com' }
    );
    expect(written).to.contain('sf project deploy start --target-org test@example.com');
    expect(JSON.stringify(result)).to.equal(before);
  });

  it('matches full dead-report snapshots for suppressed, manifest, dead-only and empty reports', async () => {
    const result = JSON.parse(await readFile('test/fixtures/render/dead-input.json', 'utf8')) as DeadCodeResult;
    const expected = JSON.parse(await readFile('test/fixtures/render/dead-snapshots.json', 'utf8')) as Record<
      string,
      string
    >;
    const before = JSON.stringify(result);
    const empty = {
      ...result,
      dead: [],
      testOnly: [],
      testOfDead: [],
      retained: [],
      suppressed: [],
      bindingSources: [],
      scanned: 0,
      rounds: 0,
      truncated: false,
      withoutSymbolTable: 0,
    };
    expect({
      standard: renderDeadCodeReport(result),
      suppressed: renderDeadCodeReport(result, { includeSuppressed: true }),
      manifest: renderDeadCodeReport(result, { manifestDir: '/project/dead-code' }),
      dryRun: renderDeadCodeReport(result, { manifestDir: '/project/dead-code', dryRun: true }),
      deadOnly: renderDeadCodeReport(result, { manifestDir: '/project/dead-code', deadOnly: true, dryRun: true }),
      empty: renderDeadCodeReport(empty),
    }).to.deep.equal(expected);
    expect(JSON.stringify(result)).to.equal(before);
  });
});
