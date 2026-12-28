export type DeadBucket = 'dead' | 'test-only' | 'test-of-dead' | 'retained' | 'suppressed';

export type ComponentRef = { id: string; name: string; type: string };

export type SymbolAnnotation = { name: string };

export type SymbolMethod = {
  name: string;
  annotations: SymbolAnnotation[];
  modifiers: string[];
  location?: { line: number; column: number };
};

export type SymbolProperty = Pick<SymbolMethod, 'name' | 'annotations' | 'modifiers'>;

export type SymbolTable = {
  tableDeclaration: { annotations: SymbolAnnotation[]; modifiers: string[] };
  methods: SymbolMethod[];
  properties?: SymbolProperty[];
  variables?: SymbolProperty[];
  interfaces: string[];
  parentClass: string;
  innerClasses: SymbolTable[];
};

export type CandidateClass = {
  id: string;
  name: string;
  symbolTable: SymbolTable | null;
};

export type DeadClassFinding = {
  id: string;
  name: string;
  bucket: DeadBucket;
  round: number;
  reason: string;
  risk?: 'di';
  riskDetail?: string;
  /** Suppressed classes only: whether the final surviving graph has no inbound references. */
  wouldBeDead?: boolean;
  referrers: ComponentRef[];
  /** All inbound referrers before any classification rounds. */
  inboundReferrers?: ComponentRef[];
  subject?: ComponentRef;
  blockedBy?: ComponentRef[];
};

/** Findings that are safe to delete only together. */
export type RemovalGroup = {
  /** The `dead` or `testOnly` findings being removed. */
  subjects: DeadClassFinding[];
  /** The `testOfDead` findings paired with them. */
  tests: DeadClassFinding[];
  /** Indexes of earlier `removalGroups` entries that hold referrers of this group and must be removed too. */
  requires: number[];
};

export type BindingSourceReport = {
  object: string;
  available: boolean;
  recordCount: number;
};

export type DeadCodeResult = {
  scanned: number;
  rounds: number;
  dead: DeadClassFinding[];
  testOnly: DeadClassFinding[];
  testOfDead: DeadClassFinding[];
  retained: DeadClassFinding[];
  suppressed: DeadClassFinding[];
  /** Every `dead`, `testOnly` and `testOfDead` finding, grouped for removal in dependency order. */
  removalGroups: RemovalGroup[];
  bindingSources: BindingSourceReport[];
  withoutSymbolTable: number;
  manifestDir?: string;
  manifestFiles?: string[];
  wouldWrite?: string[];
  staleFiles?: string[];
  incompleteDependencyTargets?: string[];
  truncated?: boolean;
};

export type QueryResult<T> = { records: T[]; done: boolean; totalSize: number };

export type ToolingConnection = {
  query?<T>(soql: string): Promise<QueryResult<T>>;
  autoFetchQuery<T>(soql: string): Promise<QueryResult<T>>;
};

export type DeadConnection = {
  tooling: ToolingConnection;
  query<T>(soql: string): Promise<QueryResult<T>>;
};
