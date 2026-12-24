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
] as const;

const hasAnnotation = (annotations: Array<{ name: string }>, expected: string): boolean =>
  annotations.some((annotation) => annotation.name === expected);

export const isTestClass = (symbolTable: SymbolTable | null, name: string): boolean => {
  if (symbolTable) return hasAnnotation(symbolTable.tableDeclaration.annotations, 'IsTest');
  return /^Test/i.test(name) || /Test$/i.test(name);
};

const entryInterfaces = new Set(ENTRY_INTERFACES.map((name) => name.toLowerCase()));

const interfaceEntryPoint = (interfaces: string[]): string | null => {
  for (const iface of interfaces) {
    // Tooling API strips type arguments; also accept qualified generic names from other callers.
    const normalized = iface.split('<')[0].trim().toLowerCase();
    if (entryInterfaces.has(normalized)) return `implements ${iface}`;
  }
  return null;
};

const findEntryPoint = (symbolTable: SymbolTable): string | null => {
  if (symbolTable.tableDeclaration.modifiers.includes('global')) return 'global class';
  if (hasAnnotation(symbolTable.tableDeclaration.annotations, 'RestResource')) return '@RestResource';
  const interfaceReason = interfaceEntryPoint(symbolTable.interfaces);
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
    const reason = findEntryPoint(innerClass);
    if (reason) return reason;
  }
  return null;
};

export const detectEntryPoint = (
  symbolTable: SymbolTable | null,
  symbolTablesByName?: ReadonlyMap<string, SymbolTable | null>
): string | null => {
  if (!symbolTable) return null;
  const own = findEntryPoint(symbolTable);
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
    const inherited = findEntryPoint(parentTable);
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
