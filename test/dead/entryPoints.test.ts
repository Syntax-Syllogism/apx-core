import { readFileSync } from 'node:fs';
import { expect } from 'chai';
import { describeDiShape, detectEntryPoint, isTestClass } from '../../src/dead/entryPoints.js';
import type { SymbolTable } from '../../src/dead/types.js';

const symbol = (overrides: Partial<SymbolTable> = {}): SymbolTable => ({
  tableDeclaration: { annotations: [], modifiers: [] },
  methods: [],
  interfaces: [],
  parentClass: '',
  innerClasses: [],
  ...overrides,
});

describe('entry-point heuristics', () => {
  const captured = (name: string): SymbolTable =>
    JSON.parse(readFileSync(`test/fixtures/dead/symbol-tables/ApxFx${name}.json`, 'utf8')) as SymbolTable;

  for (const [name, reason] of [
    ['Batch', 'implements Database.Batchable'],
    ['Comparator', 'implements System.Comparator'],
    ['Iterable', 'implements System.Iterable'],
    ['QueueableSchedulable', 'implements System.Queueable'],
    ['InvocableDto', '@InvocableVariable property name'],
  ]) {
    it(`recognizes the captured ${name} symbol table`, () => {
      expect(detectEntryPoint(captured(name))).to.equal(reason);
    });
  }

  it('detects inner-class member annotations and normalizes generic interface names', () => {
    const dto = captured('InvocableDto');
    expect(detectEntryPoint({ ...dto, properties: [] })).to.equal('@InvocableVariable property innerValue');
    expect(detectEntryPoint(symbol({ interfaces: ['database.batchable<System.List<SObject>>'] }))).to.equal(
      'implements database.batchable<System.List<SObject>>'
    );
  });

  for (const iface of ['X.Queueable', 'X.Iterable<Account>', 'Database.Queueable', 'X.System.Queueable']) {
    it(`does not recognize ${iface} as a platform entry point`, () => {
      expect(detectEntryPoint(symbol({ interfaces: [iface] }))).to.equal(null);
    });
  }

  it('recognizes qualified and unqualified platform iterator names', () => {
    for (const iface of ['System.Iterator<Account>', 'Iterator<Account>']) {
      expect(detectEntryPoint(symbol({ interfaces: [iface] }))).to.equal(`implements ${iface}`);
    }
  });

  it('recognizes annotations, interfaces, modifiers, and inner classes', () => {
    expect(
      detectEntryPoint(
        symbol({ methods: [{ name: 'run', annotations: [{ name: 'InvocableMethod' }], modifiers: [] }] })
      )
    ).to.equal('@InvocableMethod method run()');
    expect(detectEntryPoint(symbol({ interfaces: ['Database.Batchable'] }))).to.equal('implements Database.Batchable');
    expect(
      detectEntryPoint(symbol({ tableDeclaration: { annotations: [{ name: 'RestResource' }], modifiers: [] } }))
    ).to.equal('@RestResource');
    expect(
      detectEntryPoint(
        symbol({
          innerClasses: [
            symbol({ methods: [{ name: 'call', annotations: [{ name: 'AuraEnabled' }], modifiers: [] }] }),
          ],
        })
      )
    ).to.equal('@AuraEnabled method call()');
    expect(
      detectEntryPoint(symbol({ methods: [{ name: 'run', annotations: [], modifiers: ['webservice'] }] }))
    ).to.equal('webservice method run()');
  });

  it('uses symbol annotations for tests and naming fallback for uncompiled classes', () => {
    expect(
      isTestClass(symbol({ tableDeclaration: { annotations: [{ name: 'IsTest' }], modifiers: [] } }), 'Helper')
    ).to.equal(true);
    expect(isTestClass(null, 'TestLegacyClass')).to.equal(true);
    expect(isTestClass(null, 'ProductionClass')).to.equal(false);
  });

  it('describes DI shape without treating it as an entry point', () => {
    expect(describeDiShape(symbol({ interfaces: ['IAccountService'] }))).to.equal('implements IAccountService');
    expect(describeDiShape(symbol({ parentClass: 'DomainProcessAbstractAction' }))).to.equal(
      'extends DomainProcessAbstractAction'
    );
    expect(describeDiShape(symbol())).to.equal(null);
  });
});
