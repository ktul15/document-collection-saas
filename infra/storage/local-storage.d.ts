import type { ChildProcess } from 'node:child_process';
export function configuration(lane?: string): {
  enabled: true;
  endpoint: string;
  bucket: string;
  region: string;
  accessKey: string;
  secretKey: string;
  timeoutMs: number;
  maxFileBytes: number;
};
export function location(lane?: string): {
  lane: string;
  directory: string;
  port: number;
  bucket: string;
  endpoint: string;
};
export function main(args?: string[]): Promise<void>;
export function portFree(port: number): Promise<void>;
export function createStorageManagement(
  projectRoot: string,
  dependencies?: { probePort?: (port: number) => Promise<void> },
): {
  location: typeof location;
  configuration: typeof configuration;
  main: typeof main;
  portFree: typeof portFree;
};

export class StorageCommandError extends Error {
  readonly code: string;
  constructor(code: string);
}
export function commandFailure(error: unknown): string;
export function createChildLifecycle(
  child: ChildProcess,
  graceMs?: number,
): {
  completion: Promise<number | null>;
  readonly ended: boolean;
  readonly stopping: boolean;
  stop(): Promise<number | null>;
};
