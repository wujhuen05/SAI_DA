const argon2 = require('argon2');

const validPassword = (password) => typeof password === 'string' && password.length >= 12 && password.length <= 128;

function hashPassword(password) {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1
  });
}

module.exports = { validPassword, hashPassword };
