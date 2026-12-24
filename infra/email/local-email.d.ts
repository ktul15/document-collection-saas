export interface SinkOptions {
  directory: string;
  smtpPort: number;
  uiPort: number;
}
export function settings(test?: boolean): SinkOptions;
export function startSink(options?: SinkOptions): Promise<void>;
export function stopSink(options?: SinkOptions): Promise<void>;
export function cleanupSink(options?: SinkOptions): Promise<void>;
export function portFree(port: number): Promise<void>;
export function smtpReady(port: number): Promise<void>;
