export type PackageManifest = {
  version: string;
  dependencies?: Record<string, string>;
};

export declare const dependencyMajor: (name: string, range: string) => number;
export declare const selectBaselineTag: (tags: string[], currentVersion: string) => string | null;
export declare const isCiEnv: (env?: Record<string, string | undefined>) => boolean;
export declare const compareRuntimeDeps: (args: {
  current: PackageManifest;
  released: PackageManifest;
  baselineTag: string;
}) => { baselineTag: string; breakingBump: boolean; changes: string[] };
export declare const checkRuntimeDeps: (args: {
  tags: string[];
  current: PackageManifest;
  loadReleasedPackage: (tag: string) => Promise<PackageManifest>;
  env?: Record<string, string | undefined>;
  log?: (message: string) => void;
}) => Promise<
  | { skipped: true; baselineTag: null }
  | { skipped: false; baselineTag: string; breakingBump: boolean; changes: string[] }
>;
