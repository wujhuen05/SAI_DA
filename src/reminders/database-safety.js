function isLocalTestDatabase(connectionString) {
  if (typeof connectionString !== 'string' || !connectionString.trim()) return false;
  try {
    const parsed = new URL(connectionString);
    const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
    const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
    return ['postgres:', 'postgresql:'].includes(parsed.protocol)
      && localHosts.has(parsed.hostname.toLowerCase())
      && /(?:^|[_-])test$/i.test(databaseName);
  } catch {
    return false;
  }
}

module.exports = { isLocalTestDatabase };
