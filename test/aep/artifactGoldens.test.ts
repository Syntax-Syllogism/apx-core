import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'chai';
import { toDescribeView } from '../../src/aep/describe/describe.js';
import type { Flavor, GenerationPlan } from '../../src/aep/model/types.js';
import {
  buildActionNames,
  buildCriteriaNames,
  buildFieldInjectionNames,
  buildSelectorMethodNames,
  buildServiceNames,
  buildSObjectNames,
} from '../../src/aep/naming/naming.js';
import { PathResolver } from '../../src/aep/paths/paths.js';
import {
  buildActionPlan,
  buildCriteriaPlan,
  buildDomainPlan,
  buildFieldInjectionPlan,
  buildSelectorMethodPlan,
  buildSelectorPlan,
  buildServicePlan,
  buildUnitOfWorkPlan,
} from '../../src/aep/plan/planBuilders.js';

const plans = (flavor: Flavor): Record<string, GenerationPlan> => {
  const isCustom = flavor === 'at4dx';
  const apiName = isCustom ? 'pkg__Property__c' : 'Account';
  const common = { flavor, apiVersion: '62.0', paths: new PathResolver() };
  const names = buildSObjectNames({ apiName, isCustom, prefix: isCustom ? 'ax' : undefined });
  const view = toDescribeView({ name: apiName, custom: isCustom, fields: [{ name: 'Name', filterable: true }] });
  const shared = {
    selector: buildSelectorPlan({ ...common, names, view, includeBinding: isCustom }),
    domain: buildDomainPlan({ ...common, names, view, includeBinding: isCustom }),
    service: buildServicePlan({ ...common, names: buildServiceNames({ basename: 'Billing' }), includeBinding: true }),
    selectorMethod: buildSelectorMethodPlan({
      ...common,
      names: buildSelectorMethodNames({
        className: 'SelectByName',
        sobjectApiName: apiName,
        sobjectSelectorClassName: names.selectorImplementationClassName,
      }),
    }),
    unitOfWork: buildUnitOfWorkPlan({ ...common, names, bindingSequenceValue: '1000.0' }),
  };
  if (flavor === 'fflib') return shared;

  const process = { sobjectApiName: apiName, processName: 'PropertyDefaults', order: '10.1' };
  const trigger = {
    ...common,
    triggerOperation: 'Before_Insert',
    orderOfExecution: process.order,
    description: 'Configure defaults for "new" & existing properties.',
  };
  return {
    ...shared,
    action: buildActionPlan({ ...trigger, names: buildActionNames({ ...process, className: 'SetPropertyDefaults' }) }),
    criteria: buildCriteriaPlan({
      ...trigger,
      names: buildCriteriaNames({ ...process, className: 'PropertyIsActive' }),
    }),
    fieldInjection: buildFieldInjectionPlan({
      ...common,
      names: buildFieldInjectionNames({ sobjectApiName: apiName }),
      fieldNames: ['Name', 'Detail__c'],
      label: 'Property & Details',
      description: 'Fields for <Property>.',
    }),
  };
};

describe('exact generation output', () => {
  for (const flavor of ['at4dx', 'fflib'] as const) {
    for (const [name, plan] of Object.entries(plans(flavor))) {
      it(`matches the complete ${flavor}/${name} plan`, () => {
        const directory = join('test', 'fixtures', 'golden', flavor);
        const fixture = join(directory, `${name}.json`);
        if (process.env.UPDATE_GOLDEN === '1') {
          mkdirSync(directory, { recursive: true });
          writeFileSync(fixture, `${JSON.stringify(plan.artifacts, null, 2)}\n`);
        }
        expect(plan.artifacts).to.deep.equal(JSON.parse(readFileSync(fixture, 'utf8')));
      });
    }
  }
});
