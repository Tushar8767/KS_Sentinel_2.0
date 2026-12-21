/**
 * KS Sentinel 2.0 — Password Hash Generator CLI
 * Usage: node server/src/security/hashPassword.js
 */

const readline = require('readline');
const { hashPassword } = require('./authService');

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const stdoutMuted = true;
    rl._writeToOutput = function _writeToOutput(stringToWrite) {
      if (stdoutMuted && !stringToWrite.startsWith(question)) {
        rl.output.write('*');
      } else {
        rl.output.write(stringToWrite);
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const argPass = process.argv[2];
  const password = argPass || await promptHidden('Enter operator passphrase: ');
  if (!password || password.length < 8) {
    console.error('Passphrase must be at least 8 characters long.');
    process.exit(1);
  }
  const hash = hashPassword(password);
  console.log('\nAdd this to server/.env (or deployment environment variables):');
  console.log(`AUTH_PASSWORD_HASH=${hash}`);
}

if (require.main === module) {
  main();
}
