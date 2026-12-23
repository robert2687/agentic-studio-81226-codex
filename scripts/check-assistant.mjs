import { remoteRunner } from '../quality/worker-client.mjs';
import { randomUUID } from 'node:crypto';
// Run with a disposable directory containing a registry-pinned Vite manifest and lock.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dockerRunner } from '../quality/docker.mjs';
import { createVitePreview } from '../editor/vite-preview.mjs';

const dir = process.argv[2];
if (!dir) throw Error('Supply a Vite fixture directory.');
const files = new Map();
for (const name of ['package.json', 'package-lock.json']) files.set(name, await readFile(join(dir, name)));
files.set('index.html', Buffer.from('<script type="module" src="/main.js"></script>'));
files.set('main.js', Buffer.from('import "./missing.js";'));
const preview = createVitePreview(
  { captureTestSource: async () => ({ files }) },
  process.env.STUDIO_WORKER_SOCKET,
);
await assert.rejects(preview.build('fixture'), (error) => {
  console.log(error.message);
  return /missing\.js/.test(error.message);
});
files.set('main.js', Buffer.from('document.body.textContent="Studio fixture"'));
const { url } = await preview.build('fixture');
assert.ok(preview.asset(url.split('/').at(-2), 'index.html'));
console.log('Vite build produced index.html');
const runner = process.env.STUDIO_WORKER_SOCKET
  ? remoteRunner(process.env.STUDIO_WORKER_SOCKET)
  : dockerRunner();
for (const expected of [false, true]) {
  const tests = ['math.test.mjs'];
  const source =
    "import test from 'node:test';import assert from 'node:assert';test('sum',()=>assert.equal(1+1," +
    (expected ? 2 : 3) +
    '));';
  const result = await runner.run({
    containerId: randomUUID(),
    files: new Map([[tests[0], Buffer.from(source)]]),
    tests,
    signal: new AbortController().signal,
  });
  console.log(result.summary);
  assert.equal(result.summary.failed, expected ? 0 : 1);
  assert.equal(result.summary.passed, expected ? 1 : 0);
}
