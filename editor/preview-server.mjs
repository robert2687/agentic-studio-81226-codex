// Fixed HTTP responder. No project modules, project paths, command strings or provider credentials.
import http from 'node:http';
const socket = process.argv[2];
let html;
const server = http.createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/' || !html) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
});
process.on('message', (message) => {
  if (typeof message.html !== 'string' || Buffer.byteLength(message.html) > 12000000) process.exit(1);
  html = message.html;
  if (!server.listening) server.listen(socket, () => process.send({ ready: true }));
  else process.send({ ready: true });
});
process.once('disconnect', () => process.exit());
setTimeout(() => process.exit(), 1800000).unref();
