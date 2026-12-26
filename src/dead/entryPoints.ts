import type { SymbolTable } from './types.js';

export const ENTRY_METHOD_ANNOTATIONS = [
  'AuraEnabled',
  'InvocableMethod',
  'RemoteAction',
  'NamespaceAccessible',
  'InvocableVariable',
  'HttpGet',
  'HttpPost',
  'HttpPut',
  'HttpPatch',
  'HttpDelete',
] as const;

// Platform entry points that Salesforce invokes through Setup, metadata, or runtime contracts.
// Sourced from Salesforce's documented Apex interfaces and captured Tooling API symbol tables;
// qualified/unqualified aliases match the names those symbol tables report.
export const ENTRY_INTERFACES = [
  'Database.Batchable',
  'Database.InstallHandler',
  'InstallHandler',
  'System.Schedulable',
  'Schedulable',
  'System.Queueable',
  'Queueable',
  'Messaging.InboundEmailHandler',
  'System.Callable',
  'Callable',
  'Process.Plugin',
  'Auth.RegistrationHandler',
  'Database.RaisesPlatformEvents',
  'System.Comparator',
  'System.Iterable',
  'Iterable',
  'System.Iterator',
  'Iterator',
  'Auth.SamlJitHandler',
  'Auth.AuthProviderPlugin',
  'Auth.ConfigurableSelfRegHandler',
  'Site.UrlRewriter',
  'Metadata.DeployCallback',
  'Support.EmailTemplateSelector',
  'QuickAction.QuickActionDefaultsHandler',
  'System.SandboxPostCopy',
] as const;

export type EntryInterfaces = {
  include?: readonly string[];
  exclude?: readonly string[];
};

const normalizeInterface = (name: string): string => name.split('<')[0].trim().toLowerCase();

const resolveEntryInterfaces = (config?: EntryInterfaces): Set<string> => {
  const resolved = new Set(ENTRY_INTERFACES.map(normalizeInterface).filter((name) => name.length > 0));
  for (const name of config?.include ?? []) {
    const normalized = normalizeInterface(name);
    if (normalized) resolved.add(normalized);
  }
  for (const name of config?.exclude ?? []) {
    const normalized = normalizeInterface(name);
    if (normalized) resolved.delete(normalized);
  }
  return resolved;
};

const hasAnnotation = (annotations: Array<{ name: string }>, expected: string): boolean =>
  annotations.some((annotation) => annotation.name === expected);

export const isTestClass = (symbolTable: SymbolTable | null, name: string): boolean => {
  if (symbolTable) return hasAnnotation(symbolTable.tableDeclaration.annotations, 'IsTest');
  return /^Test/i.test(name) || /Test$/i.test(name);
};

const interfaceEntryPoint = (interfaces: string[], entryInterfaces: ReadonlySet<string>): string | null => {
  for (const iface of interfaces) {
    // Tooling API strips type arguments; also accept qualified generic names from other callers.
    const normalized = normalizeInterface(iface);
    if (entryInterfaces.has(normalized)) return `implements ${iface}`;
  }
  return null;
};

const findEntryPoint = (symbolTable: SymbolTable, entryInterfaces: ReadonlySet<string>): string | null => {
  if (symbolTable.tableDeclaration.modifiers.includes('global')) return 'global class';
  if (hasAnnotation(symbolTable.tableDeclaration.annotations, 'RestResource')) return '@RestResource';
  const interfaceReason = interfaceEntryPoint(symbolTable.interfaces, entryInterfaces);
  if (interfaceReason) return interfaceReason;

  for (const method of symbolTable.methods) {
    const annotation = method.annotations.find(({ name }) => ENTRY_METHOD_ANNOTATIONS.includes(name as never));
    if (annotation) return `@${annotation.name} method ${method.name}()`;
    if (method.modifiers.includes('webservice')) return `webservice method ${method.name}()`;
  }

  for (const property of symbolTable.properties ?? []) {
    const annotation = property.annotations.find(({ name }) =>
      ENTRY_METHOD_ANNOTATIONS.some((entry) => entry === name)
    );
    if (annotation) return `@${annotation.name} property ${property.name}`;
  }

  for (const innerClass of symbolTable.innerClasses) {
    const reason = findEntryPoint(innerClass, entryInterfaces);
    if (reason) return reason;
  }
  return null;
};

export const detectEntryPoint = (
  symbolTable: SymbolTable | null,
  symbolTablesByName?: ReadonlyMap<string, SymbolTable | null>,
  entryInterfaceConfig?: EntryInterfaces
): string | null => {
  if (!symbolTable) return null;
  const entryInterfaces = resolveEntryInterfaces(entryInterfaceConfig);
  const own = findEntryPoint(symbolTable, entryInterfaces);
  if (own || !symbolTablesByName) return own;
  const visitedNames = new Set<string>();
  const visitedTables = new Set<SymbolTable>([symbolTable]);
  const chain: string[] = [];
  let current = symbolTable;
  while (current.parentClass?.trim()) {
    const parentName = current.parentClass.trim();
    const parentKey = parentName.toLowerCase();
    if (visitedNames.has(parentKey)) break;
    visitedNames.add(parentKey);
    const parentTable = symbolTablesByName.get(parentKey) ?? symbolTablesByName.get(parentName);
    if (!parentTable || visitedTables.has(parentTable)) break;
    visitedTables.add(parentTable);
    chain.push(parentName);
    const inherited = findEntryPoint(parentTable, entryInterfaces);
    if (inherited) return `extends ${chain.join(' -> ')}: ${inherited}`;
    current = parentTable;
  }
  return null;
};

export const describeDiShape = (symbolTable: SymbolTable | null): string | null => {
  if (!symbolTable) return null;
  if (symbolTable.interfaces.length) return `implements ${symbolTable.interfaces.join(', ')}`;
  if (symbolTable.parentClass) return `extends ${symbolTable.parentClass}`;
  return null;
};
