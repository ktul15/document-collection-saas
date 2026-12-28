export const demoDatabase: string;
export const demoRole: string;
export const demoMarker: string;
export function assertDemoRequest(
  args: string[],
  environment: Record<string, string | undefined>,
  fileEnvironment?: Record<string, string | undefined>,
): void;
export function demoSettings(): { url: string; loginPassword: string };
