import {promises as fs} from 'node:fs';

/** Mounted storage can briefly hide a file while the worker atomically replaces it. */
export async function readRunJson(file: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || attempt === 3) throw error;
      await new Promise(resolve => setTimeout(resolve, 25 * 2 ** attempt));
    }
  }
}
