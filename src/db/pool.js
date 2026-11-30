const { Pool } = require('pg');
const { databaseUrl } = require('../config');

const pool = databaseUrl
  ? new Pool({
      connectionString: databaseUrl,
      max: 8,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 10000,
      statement_timeout: 10000
    })
  : null;

pool?.on('error', () => {
  console.error('Unexpected PostgreSQL pool error. Check the Neon connection and availability.');
});

function requirePool() {
  if (!pool) {
    const error = new Error('DATABASE_URL_REQUIRED');
    error.code = 'DATABASE_URL_REQUIRED';
    throw error;
  }
  return pool;
}

module.exports = { pool, requirePool };