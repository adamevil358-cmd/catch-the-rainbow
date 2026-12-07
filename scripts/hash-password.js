'use strict';
const readline = require('node:readline');
const argon2 = require('argon2');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question('New admin password (12+ characters): ', async (password) => {
  rl.close();
  if (password.length < 12) { console.error('Too short.'); process.exit(1); }
  console.log('\nSet this as ADMIN_PASSWORD_HASH:\n');
  console.log(await argon2.hash(password, { type: argon2.argon2id }));
});
