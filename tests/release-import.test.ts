import test from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

test('release migration preserves the running game and publishes complete verified history',async()=>{
  await promisify(execFile)(process.execPath,['--test',fileURLToPath(new URL('./release-import.cjs',import.meta.url))]);
});
