import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Lists every file under `dir`; throws on a link or any other non-regular entry. */
export function listRegularFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listRegularFiles(full));
    else if (entry.isFile()) files.push(full);
    else throw new Error(`unexpected non-regular file ${full}`);
  }
  return files;
}
