import { randomBytes, randomUUID } from 'node:crypto';
import {
  assertIntegrationTarget,
  verificationSettings,
} from '../../../../infra/postgres/prisma.js';
import { parseConfiguration } from '../../src/config/environment.js';
import { createDatabase } from '../../src/infrastructure/database/connection.js';

const csrfSecret = randomBytes(32).toString('hex');
export function testDatabaseConfiguration() {
  if (process.env.NODE_ENV !== 'test' || process.env.DCS_TEST_RUNNER !== '1')
    throw new Error('Use the guarded test runner.');
  const target = process.env.TEST_DATABASE_URL ?? '';
  assertIntegrationTarget(
    target,
    verificationSettings().testUrl,
    process.env.NODE_ENV,
  );
  return parseConfiguration({
    NODE_ENV: 'test',
    CSRF_SECRET: csrfSecret,
    DATABASE_URL: target,
    DB_QUERY_TIMEOUT_MS: '3000',
  });
}
export async function openTestPersistence() {
  const config = testDatabaseConfiguration();
  const persistence = createDatabase(config, () => {});
  try {
    await persistence.check();
    return { config, persistence };
  } catch (error) {
    await persistence.close();
    throw error;
  }
}
export function ownerFixture(prefix = 'test') {
  const suffix = randomUUID();
  return {
    name: 'Synthetic Owner',
    email: `${prefix}.${suffix}@example.test`,
    password: '  Synthetic test passphrase!  ',
    organizationName: `Synthetic Firm ${suffix}`,
  };
}
export async function clearTestData(
  persistence: ReturnType<typeof createDatabase>,
) {
  testDatabaseConfiguration();
  const identity = await persistence.client.$queryRaw<
    { database: string; role: string }[]
  >`SELECT current_database() AS database, current_user AS role`;
  if (
    identity[0]?.database !== 'document_collection_test' ||
    identity[0]?.role !== 'dcs_test'
  )
    throw new Error('Refusing cleanup outside the test database.');
  await persistence.client.$transaction([
    persistence.client.requestItem.updateMany({
      data: { currentSubmissionId: null },
    }),
    persistence.client.submission.deleteMany(),
    persistence.client.uploadIntent.deleteMany(),
    persistence.client.notificationJob.deleteMany(),
    persistence.client.idempotencyRecord.deleteMany(),
    persistence.client.requestItem.deleteMany(),
    persistence.client.request.deleteMany(),
    persistence.client.templateItem.deleteMany(),
    persistence.client.template.deleteMany(),
    persistence.client.accountNotificationJob.deleteMany(),
    persistence.client.passwordResetToken.deleteMany(),
    persistence.client.invitation.deleteMany(),
    persistence.client.auditEvent.deleteMany(),
    persistence.client.session.deleteMany(),
    persistence.client.membership.deleteMany(),
    persistence.client.client.deleteMany(),
    persistence.client.user.deleteMany(),
    persistence.client.organization.deleteMany(),
  ]);
}
