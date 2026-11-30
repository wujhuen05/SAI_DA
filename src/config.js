require('dotenv').config({ quiet: true });

const databaseUrl = process.env.DATABASE_URL?.trim() || '';
const sessionSecret = process.env.SESSION_SECRET || '';

function getSetupStatus() {
  return {
    databaseConfigured: Boolean(databaseUrl),
    sessionConfigured: Buffer.byteLength(sessionSecret, 'utf8') >= 32
  };
}

module.exports = { databaseUrl, sessionSecret, getSetupStatus };