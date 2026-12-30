import { mkdir, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

await mkdir(new URL('../.secrets/', import.meta.url), { recursive: true });
for (const name of ['jwt-secret', 'record-key']) {
  try {
    await writeFile(new URL(`../.secrets/${name}`, import.meta.url), randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
    console.log(`Created ${name}. Keep it private and backed up; its value is not printed.`);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    console.log(`Keeping existing ${name}.`);
  }
}
