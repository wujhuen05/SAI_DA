const path = require('node:path');
const dotenv = require('dotenv');

const envFile = path.resolve(__dirname, '../.env.reminder-test');
const loaded = dotenv.config({ path: envFile, override: true, quiet: true });

function refuse(message) {
  console.error(message);
  process.exitCode = 1;
}

if (loaded.error) {
  refuse('Missing .env.reminder-test. Create the local test database configuration first.');
} else {
  const connectionString = process.env.DATABASE_URL?.trim() || '';
  let isReminderTestDatabase = false;

  try {
    const parsed = new URL(connectionString);
    const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
    const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
    isReminderTestDatabase = ['postgres:', 'postgresql:'].includes(parsed.protocol)
      && localHosts.has(parsed.hostname.toLowerCase())
      && databaseName === 'saida_reminder_test'
      && parsed.search === ''
      && parsed.hash === '';
  } catch {
    isReminderTestDatabase = false;
  }

  if (!isReminderTestDatabase) {
    refuse('Refusing migration: .env.reminder-test must target local database saida_reminder_test on localhost.');
  } else {
    process.env.DOTENV_CONFIG_PATH = '.env.reminder-test';
    const { runMigrations } = require('../src/db/migrate');
    runMigrations({ through: 18 })
      .catch(() => {
        console.error('Local reminder test migration failed. Check PostgreSQL and .env.reminder-test; connection details are not printed.');
        process.exitCode = 1;
      })
      .finally(() => require('../src/db/pool').pool?.end());
  }
}
