const { setTimeout: delay } = require('node:timers/promises');
const nodemailer = require('nodemailer');
const { pool } = require('../db/pool');
const { resetDeliveryConfig } = require('./reset-delivery');
const { issueNextReset, discardExpiredRequests, discardIssuedToken } = require('./password-reset');

async function run() {
  const config = resetDeliveryConfig();
  if (!pool || !config) {
    console.error('Password reset delivery or database is not configured.');
    process.exitCode = 1;
    return;
  }
  const transport = config.mode === 'smtp' ? nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    requireTLS: true,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000
  }) : null;

  let stopping = false;
  const stop = () => { stopping = true; };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  while (!stopping) {
    try {
      await discardExpiredRequests(config.mode);
      const job = await issueNextReset(config.mode);
      if (job) {
        const url = new URL('/reset-password', config.origin);
        url.hash = new URLSearchParams({ token: job.token }).toString();
        try {
          if (transport) {
            await transport.sendMail({
              from: config.from,
              to: { address: job.email },
              subject: '사이:다 비밀번호 재설정',
              text: `아래 링크에서 30분 안에 새 비밀번호를 설정하세요.\n\n${url.href}\n\n요청한 적이 없다면 이 메일을 무시해 주세요.`
            });
          } else {
            console.info('Local password reset link:', url.href);
          }
        } catch {
          await discardIssuedToken(job.tokenHash);
          console.error('Password reset delivery failed.');
        }
        continue;
      }
    } catch {
      console.error('Password reset worker could not process a request.');
    }
    if (!stopping) await delay(5000);
  }
}

run().finally(() => pool?.end());
