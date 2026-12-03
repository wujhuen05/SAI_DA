const fs = require('node:fs/promises');
const path = require('node:path');
const { requirePool } = require('./pool');

async function runMigrations({ through } = {}) {
  if (through !== undefined && (!Number.isInteger(through) || through < 1)) {
    throw new TypeError('Migration cutoff must be a positive integer.');
  }
  const pool = requirePool();
  const migrationsDirectory = path.join(__dirname, '../../db/migrations');
  const files = (await fs.readdir(migrationsDirectory))
    .filter((file) => /^\d+_[a-z0-9_-]+\.sql$/i.test(file))
    .filter((file) => through === undefined || Number(file.match(/^\d+/)?.[0]) <= through)
    .sort();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  for (const file of files) {
    const existing = await pool.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
    if (existing.rowCount) continue;

    const sql = await fs.readFile(path.join(migrationsDirectory, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`Applied migration ${file}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

function migrationCutoffFromArgs(args) {
  const flagIndex = args.findIndex((arg) => arg === '--through' || arg.startsWith('--through='));
  if (flagIndex === -1) return undefined;
  const flag = args[flagIndex];
  const raw = flag === '--through' ? args[flagIndex + 1] : flag.slice('--through='.length);
  if (!/^\d{1,3}$/.test(raw || '')) {
    throw new TypeError('Use --through with a migration number, such as --through=18.');
  }
  const through = Number(raw);
  if (!Number.isInteger(through) || through < 1) {
    throw new TypeError('Migration cutoff must be a positive integer.');
  }
  return through;
}

if (require.main === module) {
  let through;
  let validArgs = true;
  try {
    through = migrationCutoffFromArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    validArgs = false;
  }
  if (validArgs) {
    runMigrations({ through })
      .catch((error) => {
        console.error(error.code === 'DATABASE_URL_REQUIRED'
          ? 'Set DATABASE_URL in .env before running migrations.'
          : 'Migration failed. Check DATABASE_URL, Neon access, and migration SQL.');
        process.exitCode = 1;
      })
      .finally(() => {
        return require('./pool').pool?.end();
      });
  }
}

module.exports = { migrationCutoffFromArgs, runMigrations };
