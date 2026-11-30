function resetDeliveryConfig(env = process.env) {
  let origin;
  try { origin = new URL(env.PASSWORD_RESET_APP_URL); } catch { return null; }
  if (origin.href !== origin.origin + '/') return null;
  const hosted = env.NODE_ENV === 'production' || Boolean(env.VERCEL);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (env.PASSWORD_RESET_DELIVERY === 'console' && env.NODE_ENV === 'development' && !hosted &&
    loopback && ['http:', 'https:'].includes(origin.protocol)) {
    return { mode: 'console', origin: origin.origin };
  }
  const { RESET_SMTP_HOST: host, RESET_SMTP_PORT: rawPort, RESET_SMTP_USER: user,
    RESET_SMTP_PASSWORD: pass, RESET_SMTP_FROM: from } = env;
  const port = Number(rawPort || 465);
  if (env.PASSWORD_RESET_DELIVERY === 'smtp' && origin.protocol === 'https:' &&
    host && user && pass && from && [465, 587].includes(port)) {
    return { mode: 'smtp', origin: origin.origin, host, port, user, pass, from };
  }
  return null;
}

module.exports = { resetDeliveryConfig };
