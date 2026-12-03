const path = require('node:path');
const dotenv = require('dotenv');

const envFile = path.resolve(__dirname, '../.env.resend-test');
const loaded = dotenv.config({ path: envFile, override: true, quiet: true });

function refuse(message) {
  console.error(message);
  process.exitCode = 1;
}

if (loaded.error) {
  refuse('Missing .env.resend-test. Create it from the local test setup instructions first.');
} else {
  const connectionString = process.env.DATABASE_URL?.trim() || '';
  let isLocalResendDatabase = false;

  try {
    const parsed = new URL(connectionString);
    const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
    const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
    isLocalResendDatabase = ['postgres:', 'postgresql:'].includes(parsed.protocol)
      && localHosts.has(parsed.hostname.toLowerCase())
      && databaseName === 'saida_resend_test'
      && parsed.search === ''
      && parsed.hash === '';
  } catch {
    isLocalResendDatabase = false;
  }

  if (!isLocalResendDatabase) {
    refuse('Refusing migration: .env.resend-test must target local database saida_resend_test on localhost.');
  } else {
    process.env.DOTENV_CONFIG_PATH = envFile;
    const { runMigrations } = require('../src/db/migrate');
    runMigrations()
      .catch(() => {
        console.error('Local test migration failed. Check PostgreSQL and .env.resend-test; connection details are not printed.');
        process.exitCode = 1;
      })
      .finally(() => require('../src/db/pool').pool?.end());
  }
}
