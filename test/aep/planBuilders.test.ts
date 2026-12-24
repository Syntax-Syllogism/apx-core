import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'chai';
import { toDescribeView } from '../../src/aep/describe/describe.js';
import type { PlannedArtifact } from '../../src/aep/model/types.js';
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

const readGoldenPlan = (flavor: 'at4dx' | 'fflib', name: string): PlannedArtifact[] =>
  JSON.parse(readFileSync(join('test', 'fixtures', 'golden', flavor, `${name}.json`), 'utf8')) as PlannedArtifact[];

describe('aep plan builders', () => {
  it('escapes field-injection XML values exactly once', () => {
    const text = '& < > " \'';
    const escaped = '&amp; &lt; &gt; &quot; &apos;';
    const names = buildFieldInjectionNames({ sobjectApiName: 'Account' });
    const { artifacts } = buildFieldInjectionPlan({
      names,
      flavor: 'at4dx',
      paths: new PathResolver(),
      fieldNames: [text],
      label: text,
      description: text,
    });
    expect(artifacts[0].content).to.include(`<field>${escaped}</field>`);
    expect(artifacts[0].content).to.include(`<description>${escaped}</description>`);
    for (const { content } of artifacts) expect(content).to.include(`<label>${escaped}</label>`);
    expect(() =>
      buildFieldInjectionPlan({
        names,
        flavor: 'at4dx',
        paths: new PathResolver(),
        fieldNames: ['Name'],
        label: 'Control' + String.fromCharCode(0),
        description: '',
      })
    )
      .to.throw()
      .with.property('code', 'invalid-xml-value');
  });

  it('renders the unit test names supplied by the naming result', () => {
    const view = toDescribeView({ name: 'Account', custom: false, fields: [] });
    const names = {
      ...buildSObjectNames({ apiName: 'Account', isCustom: false }),
      domainUnitTestClassName: 'DifferentTest',
    };
    const plan = buildDomainPlan({
      names,
      view,
      flavor: 'at4dx',
      apiVersion: '62.0',
      paths: new PathResolver(),
      includeBinding: false,
    });
    const unitTest = plan.artifacts.find(({ id }) => id === 'domainUnitTest');
    expect(unitTest?.relativePath).to.match(/DifferentTest\.cls$/);
    expect(unitTest?.content).to.include('private class DifferentTest');
  });

  it('validates SObject class names per artifact group across boundary plural lengths', () => {
    const paths = new PathResolver();
    for (const pluralLength of [28, 29, 36, 37, 40]) {
      const apiName = `${'O'.repeat(pluralLength - 1)}s__c`;
      const names = buildSObjectNames({ apiName, isCustom: true });
      const view = toDescribeView({ name: apiName, custom: true, fields: [{ name: 'Name', filterable: true }] });

      const uow = buildUnitOfWorkPlan({ names, flavor: 'at4dx', paths, bindingSequenceValue: '1000.0' });
      expect(uow.artifacts).to.have.length(1);

      if (pluralLength <= 36) {
        const domain = buildDomainPlan({
          names,
          view,
          flavor: 'at4dx',
          apiVersion: '62.0',
          paths,
          includeBinding: true,
        });
        expect(domain.artifacts.find(({ id }) => id === 'domainUnitTest')).to.exist;
      } else {
        expect(() => buildDomainPlan({ names, view, flavor: 'at4dx', apiVersion: '62.0', paths, includeBinding: true }))
          .to.throw()
          .with.property('code', 'invalid-identifier');
      }

      if (pluralLength <= 28) {
        const selector = buildSelectorPlan({
          names,
          view,
          flavor: 'at4dx',
          apiVersion: '62.0',
          paths,
          includeBinding: true,
        });
        expect(selector.artifacts.find(({ id }) => id === 'selectorUnitTest')).to.exist;
      } else {
        expect(() =>
          buildSelectorPlan({ names, view, flavor: 'at4dx', apiVersion: '62.0', paths, includeBinding: true })
        )
          .to.throw()
          .with.property('code', 'invalid-identifier');
      }
    }
  });

  it('validates binding metadata labels when building binding artifacts directly', () => {
    const paths = new PathResolver();
    const view = toDescribeView({ name: 'Account', custom: false, fields: [] });
    const badNames = { ...buildSObjectNames({ apiName: 'Account', isCustom: false }), applicationFactoryLabel: 'Bad_' };
    for (const build of [
      () =>
        buildSelectorPlan({ names: badNames, view, flavor: 'at4dx', apiVersion: '62.0', paths, includeBinding: true }),
      () =>
        buildDomainPlan({ names: badNames, view, flavor: 'at4dx', apiVersion: '62.0', paths, includeBinding: true }),
      () => buildUnitOfWorkPlan({ names: badNames, flavor: 'at4dx', paths, bindingSequenceValue: '1000.0' }),
    ]) {
      expect(build).to.throw().with.property('code', 'invalid-identifier');
    }
  });

  it('builds fflib selector and at4dx domain plans matching full-plan goldens', () => {
    const accountView = toDescribeView({
      name: 'Account',
      custom: false,
      fields: [{ name: 'Name', filterable: true }],
    });
    const selectorPlan = buildSelectorPlan({
      names: buildSObjectNames({ apiName: accountView.apiName, isCustom: accountView.isCustom }),
      view: accountView,
      flavor: 'fflib',
      apiVersion: '62.0',
      paths: new PathResolver(),
      includeBinding: false,
    });
    expect(selectorPlan.artifacts).to.deep.equal(readGoldenPlan('fflib', 'selector'));

    const propView = toDescribeView({
      name: 'pkg__Property__c',
      custom: true,
      fields: [{ name: 'Name', filterable: true }],
    });
    const domainPlan = buildDomainPlan({
      names: buildSObjectNames({ apiName: propView.apiName, isCustom: propView.isCustom, prefix: 'ax' }),
      view: propView,
      flavor: 'at4dx',
      apiVersion: '62.0',
      paths: new PathResolver(),
      includeBinding: true,
    });
    expect(domainPlan.artifacts).to.deep.equal(readGoldenPlan('at4dx', 'domain'));
  });

  it('builds service and selector-method plans matching full-plan goldens', () => {
    const servicePlan = buildServicePlan({
      names: buildServiceNames({ basename: 'Billing' }),
      flavor: 'at4dx',
      apiVersion: '62.0',
      paths: new PathResolver(),
      includeBinding: true,
    });
    expect(servicePlan.artifacts).to.deep.equal(readGoldenPlan('at4dx', 'service'));

    const methodPlan = buildSelectorMethodPlan({
      names: buildSelectorMethodNames({
        className: 'SelectByName',
        sobjectApiName: 'pkg__Property__c',
        sobjectSelectorClassName: 'AX_PropertiesSelector',
      }),
      flavor: 'at4dx',
      apiVersion: '62.0',
      paths: new PathResolver(),
    });
    expect(methodPlan.artifacts).to.deep.equal(readGoldenPlan('at4dx', 'selectorMethod'));
  });

  it('builds unit-of-work only for at4dx', () => {
    const names = buildSObjectNames({ apiName: 'Account', isCustom: false });
    const at4dxPlan = buildUnitOfWorkPlan({
      names,
      flavor: 'at4dx',
      paths: new PathResolver(),
      bindingSequenceValue: '1200.0',
    });
    const fflibPlan = buildUnitOfWorkPlan({
      names,
      flavor: 'fflib',
      paths: new PathResolver(),
      bindingSequenceValue: '1200.0',
    });
    expect(at4dxPlan.artifacts).to.have.length(1);
    expect(fflibPlan.artifacts).to.have.length(0);
  });

  it('builds criteria, action, and field-injection plans matching full-plan goldens', () => {
    const paths = new PathResolver();
    const process = { sobjectApiName: 'pkg__Property__c', processName: 'PropertyDefaults', order: '10.1' };
    const trigger = {
      flavor: 'at4dx' as const,
      apiVersion: '62.0',
      triggerOperation: 'Before_Insert',
      orderOfExecution: process.order,
      description: 'Configure defaults for "new" & existing properties.',
      paths,
    };

    const criteriaPlan = buildCriteriaPlan({
      ...trigger,
      names: buildCriteriaNames({ ...process, className: 'PropertyIsActive' }),
    });
    expect(criteriaPlan.artifacts).to.deep.equal(readGoldenPlan('at4dx', 'criteria'));

    const actionPlan = buildActionPlan({
      ...trigger,
      names: buildActionNames({ ...process, className: 'SetPropertyDefaults' }),
    });
    expect(actionPlan.artifacts).to.deep.equal(readGoldenPlan('at4dx', 'action'));

    const fieldInjectionPlan = buildFieldInjectionPlan({
      names: buildFieldInjectionNames({ sobjectApiName: 'pkg__Property__c' }),
      flavor: 'at4dx',
      fieldNames: ['Name', 'Detail__c'],
      label: 'Property & Details',
      description: 'Fields for <Property>.',
      paths,
    });
    expect(fieldInjectionPlan.artifacts).to.deep.equal(readGoldenPlan('at4dx', 'fieldInjection'));
  });
});
