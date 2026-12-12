import { mkdir, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

await mkdir(new URL('../.secrets/', import.meta.url), { recursive: true });
try {
  await writeFile(new URL('../.secrets/jwt-secret', import.meta.url), randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  console.log('Created the local JWT signing key. Its value is not printed and must not be committed.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('Keeping the existing JWT signing key.');
}
