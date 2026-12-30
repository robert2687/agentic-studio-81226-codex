import http from 'node:http';
import { chmod, lstat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { filePath, projectId } from '../source-control/git.mjs';
import { dockerRunner } from '../quality/docker.mjs';
import { discoverTests, excludedInput } from '../quality/discovery.mjs';
import { sanitize } from '../quality/diagnostics.mjs';
import { createVitePreview } from '../editor/vite-preview.mjs';
import { readJsonObject, send } from '../platform/http.mjs';

const socket = resolve(process.argv[2] || '.studio-worker/run.sock');
const parent = await lstat(dirname(socket));
if (!parent.isDirectory() || parent.uid !== process.getuid() || parent.mode & 0o077)
  throw Error('Use a private worker directory owned by this user with mode 0700.');
process.umask(0o077);
const runner = dockerRunner();
const active = new Set();
function unpack(entries) {
  if (!Array.isArray(entries) || entries.length > 1000) throw Error('Invalid source snapshot.');
  const files = new Map();
  let bytes = 0;
  for (const [path, value] of entries) {
    filePath(path);
    if (typeof value !== 'string' || excludedInput.test(path) || files.has(path))
      throw Error('Unsupported source file.');
    const data = Buffer.from(value, 'base64');
    bytes += data.length;
    if (bytes > 24000000) throw Error('Source limit exceeded.');
    files.set(path, data);
  }
  return files;
}
async function perform(path, body, signal) {
  if (path === '/status') return runner.status({ browser: body.browser === true });
  if (path === '/cleanup' && projectId.test(body.containerId)) {
    await runner.cleanup(body.containerId);
    return { done: true };
  }
  if (path !== '/tests' && path !== '/vite') throw Error('Unknown template.');
  const files = unpack(body.files);
  if (path === '/vite') {
    const preview = createVitePreview({
      captureTestSource: async (_, include) => ({
        files: new Map([...files].filter(([name]) => include(name))),
      }),
    });
    const result = await preview.build('worker', signal, undefined, body.target);
    return { assets: preview.exportAssets(result.url), logs:result.logs };
  }
  const { tests, containerId } = body;
  const names = discoverTests([...files.keys()]).map((item) => item.path);
  if (
    typeof containerId !== 'string' ||
    !projectId.test(containerId) ||
    !Array.isArray(tests) ||
    !tests.length ||
    tests.length > 150 ||
    tests.some((name) => !names.includes(name))
  )
    throw Error('Test selection unavailable.');
  return runner.run({ files, tests, coverage: body.coverage === true, containerId, signal });
}
const server = http.createServer(async (req, res) => {
  if (req.method !== 'POST' || active.size >= 4) return send(res, 503, { error: 'Worker unavailable.' });
  const controller = new AbortController();
  active.add(controller);
  res.once('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    const args = await readJsonObject(req, { limit: 34000000 });
    const result = await perform(req.url, args, controller.signal);
    if (!res.destroyed) send(res, 200, result);
  } catch (error) {
    if (!res.destroyed) send(res, 400, { error: sanitize(error.message, 1600) });
  } finally {
    active.delete(controller);
  }
});
server.listen(socket, async () => {
  await chmod(socket, 0o600);
  console.log('Studio worker listening on private Unix socket');
});
for (const event of ['SIGINT', 'SIGTERM'])
  process.once(event, () => {
    server.close();
    for (const control of active) control.abort();
  });
