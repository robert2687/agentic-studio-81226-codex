import http from 'node:http';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

function fetchPage(socket) {
  return new Promise((resolve, reject) => {
    const request = http.get({ socketPath: socket, path: '/', signal: AbortSignal.timeout(4000) }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (part) => {
        text += part;
      });
      res.on('error', reject);
      res.on('end', () =>
        res.statusCode === 200 && text ? resolve(text) : reject(Error('Preview returned no document.')),
      );
    });
    request.on('error', reject);
  });
}
export function previewController(editor) {
  const sessions = new Map(),
    busy = new Set();
  let closed = false;
  const describe = (s) => ({
    status: 'READY',
    entry: s.entry,
    token: s.token,
    pid: s.child.pid,
    expires: s.expires,
  });
  async function stop(id) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    if (session.child.exitCode === null && session.child.signalCode === null) {
      const exited = once(session.child, 'exit', { signal: AbortSignal.timeout(3000) }).catch(() =>
        session.child.kill('SIGKILL'),
      );
      session.child.kill();
      await exited;
    }
  }
  async function publish(session, html) {
    const { child, socket } = session;
    const ready = once(child, 'message', { signal: AbortSignal.timeout(5000) });
    child.send({ html }, (error) => {
      if (error) child.kill();
    });
    await ready;
    const response = await fetchPage(socket);
    if (response !== html) throw Error('Preview verification failed.');
    return response;
  }
  async function action(id, verb) {
    if (verb === 'stop') {
      await stop(id);
      return { status: 'STOPPED' };
    }
    if (verb === 'get_status') {
      const session = sessions.get(id);
      if (!session) return { status: 'STOPPED' };
      await fetchPage(session.socket);
      return describe(session);
    }
    if (closed || busy.has(id) || (busy.size + sessions.size >= 8 && !sessions.has(id)))
      throw Error('Preview capacity reached.');
    busy.add(id);
    let child, dir;
    try {
      const { entry } = await editor.describe(id);
      if (!entry) throw Error('No HTML entry.');
      const html = await editor.preview(id, entry, false, true);
      await stop(id);
      if (closed) throw Error('Studio is stopping.');
      dir = await mkdtemp(join(tmpdir(), 'as-'));
      const socket = join(dir, 'p.sock');
      child = fork(new URL('./preview-server.mjs', import.meta.url), [socket], {
        cwd: dir,
        env: {},
        execArgv: ['--max-old-space-size=96'],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });
      const session = { child, entry, socket, token: randomUUID(), expires: Date.now() + 1800000 };
      child.once('exit', () => {
        if (sessions.get(id) === session) sessions.delete(id);
        rm(dir, { recursive: true, force: true }).catch(() => {});
      });
      await publish(session, html);
      if (closed || !child.connected) throw Error('Preview stopped during startup.');
      sessions.set(id, session);
      return describe(session);
    } catch (error) {
      if (child) child.kill();
      else if (dir) await rm(dir, { recursive: true, force: true });
      throw error;
    } finally {
      busy.delete(id);
    }
  }
  async function page(id, token) {
    const session = sessions.get(id);
    if (!session || session.token !== token || session.expires < Date.now())
      throw Error('This preview stopped or expired.');
    if (busy.has(id)) throw Error('Preview refresh already in progress.');
    busy.add(id);
    try {
      return await publish(session, await editor.preview(id, session.entry, false, true));
    } finally {
      busy.delete(id);
    }
  }
  return {
    action,
    page,
    shutdown() {
      closed = true;
      return Promise.all([...sessions.keys()].map(stop));
    },
  };
}
