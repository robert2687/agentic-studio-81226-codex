import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSourceControl } from './source-control/github.mjs';
import { withDiff } from './editor/routes.mjs';

test('project assistant scopes context, persists history and binds approval to reviewed source', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-assistant-'));
  const calls = [];
  const settings = {
    choices: () => ({ 'model:fixture': {} }),
    invoke: async (model, role, payload, parse) => {
      calls.push({ role, schema:payload.responseSchema, ...JSON.parse(payload.prompt) });
      if (parse && calls.at(-1).context.create)
        return {
          model,
          value: parse(
            JSON.stringify({
              edits: [{ path: calls.at(-1).context.create, contents: 'export const answer=42;' }],
            }),
          ),
        };
      return {
        model,
        value: parse
          ? parse(
              JSON.stringify({
                analysis: 'Change the score',
                edits: [{ path: 'score.js', replacements: [{ from: 'score=1', to: 'score=2' }] }],
              }),
            )
          : 'See `score.js`.',
      };
    },
  };
  let repo = await createSourceControl({ dir, settings });
  t.after(async () => {
    repo.close();
    await rm(dir, { recursive: true, force: true });
  });
  const source = 'const score=1;';
  const { id } = await repo.createStarter('Score', {
    'score.js': source,
    'private.js': 'const hidden=true;',
  });
  const other = await repo.createStarter('Other', { 'other.js': 'const other=1;' });
  const git = await repo.project(id);
  const editor = repo.editor;
  const chat = (options = {}, signal = new AbortController().signal) =>
    editor.assistant.chat(
      id,
      {
        mode: 'ask',
        instruction: 'Explain',
        confirm: true,
        model: 'model:fixture',
        paths: ['score.js'],
        active: 'score.js',
        start: 6,
        end: 11,
        ...options,
      },
      git,
      signal,
    );
  await assert.rejects(chat({ confirm: false }), /Authorize/);
  await assert.rejects(chat({ paths: ['../private.js'] }), /inside/);
  await assert.rejects(chat({ mode: 'shell' }), /mode/);
  assert.equal(calls.length, 0);
  editor.assistant.record(id, 'build', 'Failed: missing dependency. password=hidden');
  const answer = await chat();
  assert.equal(answer.proposal, undefined);
  assert.deepEqual(calls[0].files, { 'score.js': source });
  assert.equal(calls[0].context.selection, 'score');
  assert.match(calls[0].context.history[0].content, /missing dependency/);
  assert.doesNotMatch(JSON.stringify(answer), /password=hidden/);
  assert.deepEqual(await editor.assistant.history(other.id), []);
  await assert.rejects(chat({}, AbortSignal.abort()), /abort/i);
  const pending = await chat({ mode: 'agent' });
  assert.deepEqual(
    calls.slice(-2).map((c) => c.role),
    ['planning', 'coding'],
  );
  assert.match(withDiff(pending.changes)[0].patch, /\+const score=2/);
  assert.deepEqual(calls.at(-1).schema.properties.edits.items.properties.path.enum,['score.js']);
  const apply = (proposal) => editor.applyProposal(id, { proposal, confirm: true });
  editor.rejectProposal(id, pending.proposal);
  await assert.rejects(apply(pending.proposal), /expired/);
  assert.equal(await repo.readFile(id, 'score.js'), source);
  const stale = await chat({ mode: 'edit' });
  await editor.save(id, { path: 'score.js', expected: source, contents: source + '\n' });
  await assert.rejects(apply(stale.proposal), /changed/);
  const approved = await chat({ mode: 'edit' });
  const result = await apply(approved.proposal);
  assert.ok(result.snapshot);
  assert.deepEqual(result.checks, [{ path: 'score.js', matched: true, supported: true, issues: [] }]);
  await assert.rejects(chat({ mode: 'edit', create: '../escape.js' }), /inside/);
  const added = await chat({ mode: 'edit', paths:[], create: 'extra.js' });
  assert.deepEqual(calls.at(-1).schema.properties.edits.items.properties.path.enum,['extra.js']);
  assert.deepEqual(calls.at(-1).schema.properties.edits.items.required,['path','contents']);
  assert.equal(await editor.readOptional(id, 'extra.js'), null);
  await apply(added.proposal);
  assert.equal(await repo.readFile(id, 'extra.js'), 'export const answer=42;');
  assert.equal(await repo.readFile(id, 'score.js'), 'const score=2;\n');
  await assert.rejects(apply(approved.proposal), /expired/);
  repo.close();
  repo = await createSourceControl({ dir, settings });
  assert.ok((await repo.editor.assistant.history(id)).some((row) => row.content.includes('Saved score.js')));
  repo.editor.assistant.clear(id);
  assert.deepEqual(await repo.editor.assistant.history(id), []);
});
