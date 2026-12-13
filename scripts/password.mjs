import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { configuredPasswordHash } from '../backend/auth.mjs';
import { encoder, randomId } from '../backend/http.mjs';

const { stdin, stdout } = process;
if (!stdin.isTTY || !stdout.isTTY) {
  console.error('Run this script in an interactive terminal.');
  process.exit(1);
}
// Send the prompt directly to stdout and discard readline's echo so the
// password never appears in the terminal.
const muted = new Writable({ write(_chunk, _encoding, done) { done(); } });
const input = createInterface({ input: stdin, output: muted, terminal: true });
try {
  stdout.write('Enter your Savepoint password (input is hidden): ');
  const password = await input.question('');
  stdout.write('\n');
  // Count Unicode code points for the minimum and UTF-8 bytes for the API limit.
  if ([...password].length < 16 || encoder.encode(password).length > 1024) {
    throw new Error('Use a password with at least 16 characters and at most 1024 UTF-8 bytes.');
  }
  const salt = randomId(24);
  console.log('APP_PASSWORD_SALT=' + salt);
  console.log('APP_PASSWORD_HASH=' + await configuredPasswordHash(password, salt));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  input.close();
}
