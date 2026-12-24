import { expect } from 'chai';
import {
  buildActionNames,
  buildCriteriaNames,
  buildFieldInjectionNames,
  buildSelectorMethodNames,
  buildServiceNames,
  buildSObjectNames,
  classFilename,
  domainProcessBindingDeveloperName,
  fieldSetFilename,
  classMetadataFilename,
  selectorInclusionBindingFilename,
  triggerFilename,
  triggerMetadataFilename,
} from '../../src/aep/naming/naming.js';

describe('aep naming', () => {
  it('strips namespace and suffix from generated metadata developer names', () => {
    for (const suffix of ['__c', '__mdt', '__e']) {
      const apiName = `pkg__Custom_Item${suffix}`;
      const names = buildSObjectNames({ apiName, isCustom: true });
      expect(names.apiName).to.equal(apiName);
      expect(names.applicationFactoryLabel).to.equal('Custom_Item');
      expect(names.selectorBindingMetadataFileName).to.equal(
        'ApplicationFactory_SelectorBinding.Custom_Item.md-meta.xml'
      );
      expect(buildFieldInjectionNames({ sobjectApiName: apiName }).bindingDeveloperName).to.equal(
        'SelectorInclusion_CustomItemFields'
      );
    }
  });

  it('rejects overlong types, illegal underscores, and invalid metadata developer names', () => {
    for (const [build, expectedKind, expectedValue] of [
      [() => buildServiceNames({ basename: 'S'.repeat(30) }), 'Apex type name', `${'S'.repeat(30)}ServiceImpl`],
      [() => buildServiceNames({ basename: 'Foo__Bar' }), 'service basename', 'Foo__Bar'],
      [() => buildServiceNames({ basename: 'Foo_' }), 'service basename', 'Foo_'],
      [() => buildServiceNames({ basename: 'Billing', prefix: 'ax_' }), 'prefix', 'ax_'],
      [() => buildServiceNames({ basename: 'Billing', prefix: 'a__b' }), 'prefix', 'a__b'],
      [() => buildSObjectNames({ apiName: 'Account', isCustom: false, prefix: 'ax_' }), 'prefix', 'ax_'],
      [
        () => buildSObjectNames({ apiName: `${'O'.repeat(41)}__c`, isCustom: true }),
        'metadata developer name',
        'O'.repeat(41),
      ],
      [
        () =>
          buildSelectorMethodNames({
            className: 'Foo__Bar',
            sobjectApiName: 'Account',
            sobjectSelectorClassName: 'AccountsSelector',
          }),
        'Apex type name',
        'Foo__Bar',
      ],
      [
        () =>
          buildSelectorMethodNames({
            className: 'SelectById',
            sobjectApiName: 'Account',
            sobjectSelectorClassName: 'Foo_',
          }),
        'Apex type name',
        'Foo_',
      ],
      [
        () => buildActionNames({ className: 'Foo__Bar', sobjectApiName: 'Account', order: '10.1' }),
        'Apex type name',
        'Foo__Bar',
      ],
      [
        () =>
          buildCriteriaNames({
            className: 'ValidCriteria',
            sobjectApiName: 'Account',
            processName: 'Foo_',
            order: '10.1',
          }),
        'process name',
        'Foo_',
      ],
      [
        () => buildFieldInjectionNames({ sobjectApiName: 'Account', fieldsetName: 'Trailing_' }),
        'metadata developer name',
        'Trailing_',
      ],
    ] as const) {
      expect(build)
        .to.throw()
        .that.includes({ code: 'invalid-identifier' })
        .with.deep.property('data', { kind: expectedKind, value: expectedValue });
    }
  });

  it('defers derived class-name length validation out of buildSObjectNames', () => {
    for (const length of [28, 29, 36, 37, 40]) {
      const apiName = `${'O'.repeat(length - 1)}s__c`;
      const names = buildSObjectNames({ apiName, isCustom: true });
      expect(names.domainImplementationClassName).to.have.length(length);
      expect(names.selectorUnitTestClassName).to.have.length(length + 12);
      expect(names.domainUnitTestClassName).to.have.length(length + 4);
    }
  });

  it('builds standard object names', () => {
    const names = buildSObjectNames({ apiName: 'Account', isCustom: false });
    expect(names.selectorImplementationClassName).to.equal('AccountsSelector');
    expect(names.selectorInterfaceClassName).to.equal('IAccountsSelector');
    expect(names.domainImplementationClassName).to.equal('Accounts');
    expect(names.applicationFactoryLabel).to.equal('Account');
    expect(names.selectorBindingMetadataFileName).to.equal('ApplicationFactory_SelectorBinding.Account.md-meta.xml');
  });

  it('builds custom object names with prefix', () => {
    const names = buildSObjectNames({ apiName: 'FOOBAR_Property__c', isCustom: true, prefix: 'foobar' });
    expect(names.selectorImplementationClassName).to.equal('FOOBAR_PropertiesSelector');
    expect(names.domainImplementationClassName).to.equal('FOOBAR_Properties');
    expect(names.applicationFactoryLabel).to.equal('FOOBAR_Property');
    expect(names.selectorBindingMetadataFileName).to.equal(
      'ApplicationFactory_SelectorBinding.FOOBAR_Property.md-meta.xml'
    );
    expect(names.domainBindingMetadataFileName).to.equal(
      'ApplicationFactory_DomainBinding.FOOBAR_Property.md-meta.xml'
    );
    expect(names.unitOfWorkBindingMetadataFileName).to.equal(
      'ApplicationFactory_UnitOfWorkBinding.FOOBAR_Property.md-meta.xml'
    );
  });

  it('builds service and selector-method names', () => {
    const service = buildServiceNames({ basename: 'LimitMonitors' });
    expect(service.interfaceClassName).to.equal('ILimitMonitorsService');
    expect(service.bindingMetadataFileName).to.equal(
      'ApplicationFactory_ServiceBinding.ILimitMonitorsService.md-meta.xml'
    );

    const method = buildSelectorMethodNames({
      className: 'SelectBySloganMethod',
      sobjectApiName: 'Account',
      sobjectSelectorClassName: 'AccountsSelector',
    });
    expect(method.unitTestClassName).to.equal('SelectBySloganMethodTest');
  });

  it('builds canonical apex filenames', () => {
    expect(classFilename('Foo')).to.equal('Foo.cls');
    expect(classMetadataFilename('Foo')).to.equal('Foo.cls-meta.xml');
    expect(triggerFilename('Foo')).to.equal('Foo.trigger');
    expect(triggerMetadataFilename('Foo')).to.equal('Foo.trigger-meta.xml');
    expect(fieldSetFilename('SelectorInclusion_AccountFields')).to.equal(
      'SelectorInclusion_AccountFields.fieldSet-meta.xml'
    );
  });

  it('builds domain-process names with process-name and class fallback', () => {
    const devName = domainProcessBindingDeveloperName({
      className: 'AccountNameContainsFishCriteria',
      processName: 'FishCompanySlogans',
      order: '10.10',
      type: 'Criteria',
    });
    expect(devName).to.equal('FishCompanySlogans10_10Criteria');

    const criteria = buildCriteriaNames({
      className: 'AccountNameContainsFishCriteria',
      sobjectApiName: 'Account',
      order: '10.1',
    });
    expect(criteria.bindingDeveloperName).to.equal('AccountNameContainsFishCriteria');
    expect(criteria.bindingMetadataFileName).to.equal(
      'DomainProcessBinding.AccountNameContainsFishCriteria.md-meta.xml'
    );

    const action = buildActionNames({
      className: 'DefaultAccountSloganBasedOnNameAction',
      sobjectApiName: 'Account',
      processName: 'FishCompanySlogans',
      order: '10.2',
    });
    expect(action.bindingDeveloperName).to.equal('FishCompanySlogans10_2Action');
    expect(action.unitTestClassName).to.equal('DefaultAccountSloganBasedOnNameActioTest');
  });

  it('builds field-injection names and filenames', () => {
    const defaults = buildFieldInjectionNames({ sobjectApiName: 'Account' });
    expect(defaults.fieldsetName).to.equal('SelectorInclusion_AccountFields');
    expect(defaults.fieldSetFileName).to.equal('SelectorInclusion_AccountFields.fieldSet-meta.xml');
    expect(defaults.bindingMetadataFileName).to.equal(
      'SelectorConfig_FieldSetInclusion.SelectorInclusion_AccountFields.md-meta.xml'
    );
    expect(selectorInclusionBindingFilename('CustomBinding')).to.equal(
      'SelectorConfig_FieldSetInclusion.CustomBinding.md-meta.xml'
    );

    const explicit = buildFieldInjectionNames({
      sobjectApiName: 'Account',
      fieldsetName: 'AccountFieldsFromMarketing',
    });
    expect(explicit.fieldsetName).to.equal('AccountFieldsFromMarketing');

    const customDefault = buildFieldInjectionNames({ sobjectApiName: 'CKR_ChecklistInstance__c' });
    expect(customDefault.fieldsetName).to.equal('SelectorInclusion_CKRChecklistInstFields');
    expect(customDefault.fieldsetName.length).to.equal(40);
  });
});
