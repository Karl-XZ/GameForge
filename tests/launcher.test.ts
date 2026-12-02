import test from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

test('terminal reads, candidate integrity and failed worker restarts retain their contracts',async()=>{
  await promisify(execFile)(process.execPath,[fileURLToPath(new URL('./launch-and-summary.cjs',import.meta.url))]);
});
