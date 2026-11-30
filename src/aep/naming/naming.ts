import { ApxError } from '../../errors.js';
import { pluralizeWord } from './pluralize.js';

export const CLASS_FILE_EXTENSION = '.cls';
export const METADATA_FILE_EXTENSION = '-meta.xml';
export const TRIGGER_FILE_EXTENSION = '.trigger';
export const FIELD_SET_FILE_EXTENSION = '.fieldSet-meta.xml';
export const MAX_APEX_TYPE_NAME_LENGTH = 40;
export const MAX_CUSTOM_METADATA_RECORD_NAME_LENGTH = 40;

export const APEX_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*$/;
const METADATA_IDENTIFIER = /^[A-Za-z](?:[A-Za-z0-9]|_(?=[A-Za-z0-9]))*$/;
export const SOBJECT_IDENTIFIER =
  /^(?:[A-Za-z][A-Za-z0-9]*__)?[A-Za-z](?:[A-Za-z0-9]|_(?=[A-Za-z0-9]))*__(?:c|mdt|e)$|^[A-Za-z](?:[A-Za-z0-9]|_(?=[A-Za-z0-9]))*$/i;

const validateIdentifier = (value: string, kind: string, pattern: RegExp, maxLength = Infinity): string => {
  if (!pattern.test(value) || value.length > maxLength) {
    throw new ApxError('invalid-identifier', `Invalid ${kind}: "${value}".`, { kind, value });
  }
  return value;
};
const apexName = (name: string): string =>
  validateIdentifier(name, 'Apex type name', APEX_IDENTIFIER, MAX_APEX_TYPE_NAME_LENGTH);
const metadataName = (name: string): string =>
  validateIdentifier(name, 'metadata developer name', METADATA_IDENTIFIER, MAX_CUSTOM_METADATA_RECORD_NAME_LENGTH);
export const validateSObjectName = (name: string): string =>
  validateIdentifier(name, 'SObject API name', SOBJECT_IDENTIFIER);

export const classFilename = (className: string): string => `${apexName(className)}${CLASS_FILE_EXTENSION}`;
export const classMetadataFilename = (className: string): string =>
  `${classFilename(className)}${METADATA_FILE_EXTENSION}`;
export const triggerFilename = (triggerName: string): string => `${apexName(triggerName)}${TRIGGER_FILE_EXTENSION}`;
export const triggerMetadataFilename = (triggerName: string): string =>
  `${triggerFilename(triggerName)}${METADATA_FILE_EXTENSION}`;
export const fieldSetFilename = (fieldSetName: string): string =>
  `${metadataName(fieldSetName)}${FIELD_SET_FILE_EXTENSION}`;

export type SObjectNameInput = { apiName: string; isCustom: boolean; prefix?: string };

export type SObjectNames = {
  apiName: string;
  isCustom: boolean;
  selectorInterfaceClassName: string;
  selectorImplementationClassName: string;
  selectorUnitTestClassName: string;
  selectorBindingMetadataFileName: string;
  domainInterfaceClassName: string;
  domainImplementationClassName: string;
  domainUnitTestClassName: string;
  domainBindingMetadataFileName: string;
  unitOfWorkBindingMetadataFileName: string;
  applicationFactoryLabel: string;
};

export type ServiceNameInput = { basename: string; prefix?: string };
export type ServiceNames = {
  facadeClassName: string;
  interfaceClassName: string;
  implementationClassName: string;
  exceptionClassName: string;
  unitTestClassName: string;
  bindingMetadataFileName: string;
};

export type SelectorMethodNameInput = {
  className: string;
  sobjectApiName: string;
  sobjectSelectorClassName: string;
};

export type SelectorMethodNames = {
  className: string;
  unitTestClassName: string;
  sobjectApiName: string;
  sobjectSelectorClassName: string;
};

export type DomainProcessNameInput = {
  className: string;
  sobjectApiName: string;
  processName?: string;
  order: string;
};

export type DomainProcessType = 'Criteria' | 'Action';

export type DomainProcessNames = {
  className: string;
  unitTestClassName: string;
  sobjectApiName: string;
  bindingDeveloperName: string;
  bindingMetadataFileName: string;
};

export type FieldInjectionNameInput = {
  sobjectApiName: string;
  fieldsetName?: string;
};

export type FieldInjectionNames = {
  sobjectApiName: string;
  fieldsetName: string;
  fieldSetFileName: string;
  bindingDeveloperName: string;
  bindingMetadataFileName: string;
};

const classPrefix = (prefix?: string): string =>
  prefix ? `${validateIdentifier(prefix, 'prefix', APEX_IDENTIFIER).toUpperCase()}_` : '';
const withUnitTestSuffix = (className: string): string => {
  const suffix = 'Test';
  const maxBaseLength = MAX_APEX_TYPE_NAME_LENGTH - suffix.length;
  const base = className.length > maxBaseLength ? className.slice(0, maxBaseLength) : className;
  return `${base}${suffix}`;
};
const truncateToMaxLength = (value: string, maxLength: number): string =>
  value.length > maxLength ? value.slice(0, maxLength) : value;

const stripLeadingPrefix = (apiName: string, prefixValue: string): string => {
  if (!prefixValue) return apiName;
  const matcher = new RegExp(`^${prefixValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
  return apiName.replace(matcher, '');
};

const baseNameFromApi = (apiName: string, prefix?: string): string => {
  const pref = classPrefix(prefix);
  const withoutPrefix = stripLeadingPrefix(apiName, pref);
  const cleaned = withoutPrefix.replaceAll('_', '');
  return pluralizeWord(cleaned);
};

const unqualifiedObjectName = (apiName: string): string =>
  validateSObjectName(apiName)
    .replace(/__(?:c|mdt|e)$/i, '')
    .replace(/^[A-Za-z][A-Za-z0-9]*__/, '');

export const buildSObjectNames = ({ apiName, isCustom, prefix }: SObjectNameInput): SObjectNames => {
  const pref = classPrefix(prefix);
  const applicationFactoryLabel = metadataName(unqualifiedObjectName(apiName));
  const base = baseNameFromApi(applicationFactoryLabel, prefix);
  const selectorImplementationClassName = `${pref}${base}Selector`;
  const selectorInterfaceClassName = `${pref}I${base}Selector`;
  const domainImplementationClassName = `${pref}${base}`;
  const domainInterfaceClassName = `${pref}I${base}`;
  const selectorUnitTestClassName = `${selectorImplementationClassName}Test`;
  const domainUnitTestClassName = `${domainImplementationClassName}Test`;
  [
    selectorImplementationClassName,
    selectorInterfaceClassName,
    selectorUnitTestClassName,
    domainImplementationClassName,
    domainInterfaceClassName,
    domainUnitTestClassName,
  ].forEach(apexName);
  return {
    apiName,
    isCustom,
    selectorInterfaceClassName,
    selectorImplementationClassName,
    selectorUnitTestClassName,
    selectorBindingMetadataFileName: `ApplicationFactory_SelectorBinding.${applicationFactoryLabel}.md-meta.xml`,
    domainInterfaceClassName,
    domainImplementationClassName,
    domainUnitTestClassName,
    domainBindingMetadataFileName: `ApplicationFactory_DomainBinding.${applicationFactoryLabel}.md-meta.xml`,
    unitOfWorkBindingMetadataFileName: `ApplicationFactory_UnitOfWorkBinding.${applicationFactoryLabel}.md-meta.xml`,
    applicationFactoryLabel,
  };
};

export const buildServiceNames = ({ basename, prefix }: ServiceNameInput): ServiceNames => {
  const pref = classPrefix(prefix);
  validateIdentifier(basename, 'service basename', APEX_IDENTIFIER);
  const facadeClassName = `${pref}${basename}Service`;
  const interfaceClassName = `${pref}I${basename}Service`;
  const implementationClassName = `${pref}${basename}ServiceImpl`;
  const exceptionClassName = `${pref}${basename}ServiceException`;
  const unitTestClassName = `${facadeClassName}Test`;
  [facadeClassName, implementationClassName, exceptionClassName, unitTestClassName].forEach(apexName);
  metadataName(interfaceClassName);
  return {
    facadeClassName,
    interfaceClassName,
    implementationClassName,
    exceptionClassName,
    unitTestClassName,
    bindingMetadataFileName: `ApplicationFactory_ServiceBinding.${interfaceClassName}.md-meta.xml`,
  };
};

export const buildSelectorMethodNames = ({
  className,
  sobjectApiName,
  sobjectSelectorClassName,
}: SelectorMethodNameInput): SelectorMethodNames => ({
  className: apexName(className),
  unitTestClassName: withUnitTestSuffix(className),
  sobjectApiName: validateSObjectName(sobjectApiName),
  sobjectSelectorClassName: apexName(sobjectSelectorClassName),
});

const toBindingOrderToken = (order: string): string => order.replaceAll('.', '_');

export const domainProcessBindingDeveloperName = (args: {
  className: string;
  processName?: string;
  order: string;
  type: DomainProcessType;
}): string => {
  const processName = args.processName?.trim();
  return processName ? `${processName}${toBindingOrderToken(args.order)}${args.type}` : args.className;
};

const domainProcessBindingFilename = (developerName: string): string =>
  `DomainProcessBinding.${metadataName(developerName)}.md-meta.xml`;

const buildDomainProcessNames = (args: DomainProcessNameInput, type: DomainProcessType): DomainProcessNames => {
  apexName(args.className);
  validateSObjectName(args.sobjectApiName);
  if (args.processName?.trim()) validateIdentifier(args.processName.trim(), 'process name', APEX_IDENTIFIER);
  const bindingDeveloperName = metadataName(
    domainProcessBindingDeveloperName({
      className: args.className,
      processName: args.processName,
      order: args.order,
      type,
    })
  );
  return {
    className: args.className,
    unitTestClassName: withUnitTestSuffix(args.className),
    sobjectApiName: args.sobjectApiName,
    bindingDeveloperName,
    bindingMetadataFileName: domainProcessBindingFilename(bindingDeveloperName),
  };
};

export const buildCriteriaNames = (args: DomainProcessNameInput): DomainProcessNames =>
  buildDomainProcessNames(args, 'Criteria');

export const buildActionNames = (args: DomainProcessNameInput): DomainProcessNames =>
  buildDomainProcessNames(args, 'Action');

export const selectorInclusionBindingFilename = (developerName: string): string =>
  `SelectorConfig_FieldSetInclusion.${metadataName(developerName)}.md-meta.xml`;

export const buildFieldInjectionNames = ({
  sobjectApiName,
  fieldsetName,
}: FieldInjectionNameInput): FieldInjectionNames => {
  const prefix = 'SelectorInclusion_';
  const suffix = 'Fields';
  const maxFieldsetNameLength = MAX_APEX_TYPE_NAME_LENGTH;
  const maxBaseLength = Math.max(1, maxFieldsetNameLength - prefix.length - suffix.length);
  const defaultBase = truncateToMaxLength(unqualifiedObjectName(sobjectApiName).replaceAll('_', ''), maxBaseLength);
  const defaultFieldsetName = `${prefix}${defaultBase}${suffix}`;
  const trimmedFieldsetName = fieldsetName?.trim() ?? '';
  const candidateFieldsetName = trimmedFieldsetName.length > 0 ? trimmedFieldsetName : defaultFieldsetName;
  const resolvedFieldsetName = metadataName(candidateFieldsetName);
  const bindingDeveloperName = resolvedFieldsetName;
  return {
    sobjectApiName,
    fieldsetName: resolvedFieldsetName,
    fieldSetFileName: fieldSetFilename(resolvedFieldsetName),
    bindingDeveloperName,
    bindingMetadataFileName: selectorInclusionBindingFilename(bindingDeveloperName),
  };
};
