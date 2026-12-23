import http from 'node:http';
export function workerCall(socketPath, action, { signal, files, ...args } = {}) {
  const payload = JSON.stringify({
    ...args,
    files: files && Array.from(files, ([path, data]) => [path, Buffer.from(data).toString('base64')]),
  });
  const limit = AbortSignal.timeout(action === 'vite' ? 270000 : action === 'tests' ? 240000 : 20000);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: '/' + action,
        method: 'POST',
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > 8000000) res.destroy(Error('Worker response too large.'));
          else chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString());
            if (res.statusCode !== 200) throw Error(data.error || 'Worker failed.');
            resolve(data);
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}
export function remoteRunner(socket) {
  return {
    status: (options) => workerCall(socket, 'status', options),
    run: (job) => workerCall(socket, 'tests', job),
    cleanup: (containerId) => workerCall(socket, 'cleanup', { containerId }),
  };
}
