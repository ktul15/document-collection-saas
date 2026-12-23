export function assertIntegrationTarget(
  url: string,
  expected: string,
  mode: string | undefined,
): void;
export function verificationSettings(): {
  developmentUrl: string;
  shadowUrl: string;
  testUrl: string;
};
export function main(args: string[]): Promise<void>;
