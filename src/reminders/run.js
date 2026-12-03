const { databaseUrl } = require('../config');
const { pool } = require('../db/pool');
const { reminderSweep } = require('./sweep');
const { isLocalTestDatabase } = require('./database-safety');

async function main() {
  if (process.env.DOTENV_CONFIG_PATH !== '.env.reminder-test' || !isLocalTestDatabase(databaseUrl)) {
    throw new Error('REMINDER_SWEEP_REQUIRES_LOCAL_TEST_DATABASE');
  }
  if (!pool) throw new Error('DATABASE_URL_REQUIRED');
  const result = await reminderSweep(pool);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

main()
  .catch(() => {
    process.stderr.write('Reminder sweep failed. Check DATABASE_URL and apply migrations 001–018 to the target database.\n');
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool?.end();
  });
