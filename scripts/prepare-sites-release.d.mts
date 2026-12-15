export const SYNC_DIRECTORIES: string[];
export const SYNC_FILES: string[];
export const PROTECTED_TOP_LEVEL_PATHS: string[];
export const SCHEMA_SENSITIVE_PREFIXES: string[];
export const SCHEMA_SENSITIVE_FILES: string[];

export interface PrepareSitesReleaseOptions {
  sourceDir?: string;
  targetDir?: string;
  init?: boolean;
  dryRun?: boolean;
  skipBuild?: boolean;
  quiet?: boolean;
}

export interface PrepareSitesReleaseResult {
  sourceDir: string;
  targetDir: string;
  dryRun: boolean;
  init: boolean;
  skipBuild: boolean;
  hosting: {
    exists: boolean;
    configured: boolean;
    d1Configured: boolean;
  };
  addedFiles: string[];
  updatedFiles: string[];
  deletedFiles: string[];
  changedFiles: string[];
  schemaChanged: boolean;
  backupRequired: boolean;
  schemaChangedFiles: string[];
  buildVerified: boolean;
  backupAdvice: string;
}

export function isProtectedPath(relPath: string): boolean;
export function isSchemaSensitivePath(relPath: string): boolean;
export function filesDifferIgnoreCrlf(
  relPath: string,
  srcBuf: Buffer,
  dstBuf: Buffer,
): boolean;
export function verifySitesBuildArtifacts(targetDir: string): Promise<void>;
export function prepareSitesRelease(
  options?: PrepareSitesReleaseOptions,
): Promise<PrepareSitesReleaseResult>;
export function parseCliArgs(
  argv: string[],
  env?: Record<string, string | undefined>,
): {
  targetDir: string | undefined;
  init: boolean;
  dryRun: boolean;
  skipBuild: boolean;
  json: boolean;
  help: boolean;
};
