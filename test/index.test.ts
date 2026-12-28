import { expect } from 'chai';
import { BINDING_SOURCES } from '../src/dead/bindings.js';
import { ENTRY_INTERFACES, ENTRY_METHOD_ANNOTATIONS } from '../src/dead/entryPoints.js';
import * as api from '../src/index.js';

describe('public API', () => {
  it('exports exactly the pinned keys', () => {
    // Update this list deliberately when the public API changes; see the
    // versioning rules in docs/design/0001-apx-core-boundaries.md.
    expect(Object.keys(api).sort()).to.deep.equal([
      'APX_ERROR_CODES',
      'ApxError',
      'BINDING_SOURCES',
      'DEFAULT_API_VERSION',
      'DEFAULT_LAYOUT',
      'DEFAULT_OUTPUT_PATH',
      'ENTRY_INTERFACES',
      'ENTRY_METHOD_ANNOTATIONS',
      'GenerationEngine',
      'MAX_ROUNDS',
      'ORDER_PATTERN',
      'PathResolver',
      'TRIGGER_OPERATION_OPTIONS',
      'applyGeneration',
      'boolean',
      'buildActionNames',
      'buildActionPlan',
      'buildCriteriaNames',
      'buildCriteriaPlan',
      'buildDomainPlan',
      'buildFieldInjectionNames',
      'buildFieldInjectionPlan',
      'buildSObjectNames',
      'buildSelectorMethodNames',
      'buildSelectorMethodPlan',
      'buildSelectorPlan',
      'buildServiceNames',
      'buildServicePlan',
      'buildUnitOfWorkPlan',
      'checkCancelled',
      'classifyClasses',
      'combinePlans',
      'commandDescriptors',
      'dead',
      'deadOptionsSchema',
      'describeError',
      'describeTarget',
      'domainProcessBindingDeveloperName',
      'endProgress',
      'enumValue',
      'fetchClassInventory',
      'fetchDependencyGraph',
      'file',
      'generate',
      'generateAction',
      'generateActionOptionsSchema',
      'generateCriteria',
      'generateCriteriaOptionsSchema',
      'generateDomain',
      'generateDomainOptionsSchema',
      'generateOptionsSchema',
      'generateSelector',
      'generateSelectorFieldInjection',
      'generateSelectorFieldInjectionOptionsSchema',
      'generateSelectorMethod',
      'generateSelectorMethodOptionsSchema',
      'generateSelectorOptionsSchema',
      'generateService',
      'generateServiceOptionsSchema',
      'generateUnitOfWork',
      'generateUnitOfWorkOptionsSchema',
      'getErrorCause',
      'isApxError',
      'isOptionsValidationError',
      'isValidOrderValue',
      'isWithinCustomMetadataNameLimit',
      'planGeneration',
      'renderDeadCodeReport',
      'renderDeadCodeReportBlocks',
      'renderDestructiveChanges',
      'renderEmptyPackage',
      'renderGenerationPlan',
      'renderGenerationResult',
      'requireConnection',
      'resolveApiVersion',
      'resolveOutputBase',
      'resolveProjectApiVersion',
      'scanBindings',
      'startProgress',
      'text',
      'toDescribeView',
      'uiHints',
      'useCases',
      'writeDeadCodeManifest',
      'writeDestructiveManifest',
    ]);
  });

  it('re-exports dead-code entry-point and binding rule lists unchanged', () => {
    expect(api.ENTRY_METHOD_ANNOTATIONS).to.equal(ENTRY_METHOD_ANNOTATIONS);
    expect(api.ENTRY_METHOD_ANNOTATIONS).to.deep.equal(ENTRY_METHOD_ANNOTATIONS);
    expect(api.ENTRY_METHOD_ANNOTATIONS).to.not.be.empty;
    expect(api.ENTRY_METHOD_ANNOTATIONS).to.include('HttpDelete');

    expect(api.ENTRY_INTERFACES).to.equal(ENTRY_INTERFACES);
    expect(api.ENTRY_INTERFACES).to.deep.equal(ENTRY_INTERFACES);
    expect(api.ENTRY_INTERFACES).to.not.be.empty;
    expect(api.ENTRY_INTERFACES).to.include.members(['Database.InstallHandler', 'InstallHandler']);

    expect(api.BINDING_SOURCES).to.equal(BINDING_SOURCES);
    expect(api.BINDING_SOURCES).to.deep.equal(BINDING_SOURCES);
    expect(api.BINDING_SOURCES).to.not.be.empty;
    expect(api.BINDING_SOURCES.map((source) => source.object)).to.include('PlatformEvents_Subscription__mdt');
  });
});
