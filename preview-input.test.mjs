import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePreview} from './editor/preview-input.mjs';

const fixture=()=>new Map([
  ['package.json','{"workspaces":["frontend"]}'],
  ['frontend/package.json','{"scripts":{"install":"ignored"},"dependencies":{"@google/genai":"latest","vite":"^6.0.0"}}'],
  ['frontend/index.html','<script src="https://cdn.tailwindcss.com"></script><script type="module" src="./index.tsx"></script><script type="module" src="/index.js"></script>'],
  ['frontend/index.tsx','']
]);
test('nested Vite app is isolated from siblings and keeps original files intact',()=>{
  const input=fixture();
  const result=preparePreview(input);
  assert.equal(result.files.size,4);
  assert.ok(result.tailwind);
  assert.doesNotMatch(result.files.get('index.html'),/index\.js|https:/);
  assert.match(input.get('frontend/index.html'),/index\.js/);
  assert.equal(JSON.parse(result.manifest).scripts,undefined);
});
test('preserves real JS entry and package lock',()=>{
  const input=fixture();
  input.set('frontend/index.js','');
  input.set('frontend/package-lock.json','{}');
  const result=preparePreview(input);
  assert.match(result.files.get('index.html'),/index\.js/);
  assert.equal(result.lock,'{}');
});
test('rejects external dependencies in unlocked manifests',()=>{
  for(const version of ['file:../path','git+ssh://host','https://host','org/repo','workspace:*']){
    const input=fixture();
    input.set('frontend/package.json',JSON.stringify({dependencies:{vite:version}}));
    assert.throws(()=>preparePreview(input),/registry/);
  }
});
test('uses compatible Marked only for unlocked latest with legacy renderer',()=>{
  const input=fixture();
  input.set('frontend/package.json','{"dependencies":{"marked":"latest","vite":"latest"}}');
  assert.equal(JSON.parse(preparePreview(input).manifest).dependencies.marked,'latest');
  input.set('frontend/Markdown.tsx',"import { Renderer } from 'marked'; renderer.paragraph = (text: string) => text;");
  assert.equal(JSON.parse(preparePreview(input).manifest).dependencies.marked,'12.0.2');
});
test('selects the requested frontend in a multi-app repository',()=>{
  const input=fixture();
  input.set('docs/package.json','{"devDependencies":{"vite":"^6"}}');
  input.set('docs/index.html','Docs');
  assert.throws(()=>preparePreview(input),/Choose/);
  assert.equal(preparePreview(input,'docs/package.json').files.get('index.html'),'Docs');
  assert.equal(preparePreview(input,'frontend/package.json').custom,false);
  assert.throws(()=>preparePreview(input,'../package.json'),/existing/);
});
test('explicit npm build target needs no source HTML and keeps scripts out of installation',()=>{
  const input=new Map([['site/package.json','{"scripts":{"build":"node build.js"}}'],['site/build.js','']]);
  const result=preparePreview(input,'site/package.json');
  assert.equal(result.custom,true);
  assert.equal(result.files.has('index.html'),false);
  assert.equal(JSON.parse(result.manifest).scripts,undefined);
  assert.throws(()=>preparePreview(input),/Choose/);
  input.set('site/package.json','{}');
  assert.throws(()=>preparePreview(input,'site/package.json'),/No npm build/);
});
