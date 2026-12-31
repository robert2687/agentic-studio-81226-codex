import test from 'node:test';
import assert from 'node:assert/strict';
import {Session} from './mcp/client.mjs';
test('Docker Gateway negotiates stdio and returns UTC',{skip:process.env.STUDIO_MCP_TEST!=='1'&&'Set STUDIO_MCP_TEST=1 with Docker Desktop running'},async()=>{
  const client=new Session(),signal=AbortSignal.timeout(100000);
  try{
    assert.ok((await client.connect(signal,90000)).tools.includes('get_current_time'));
    assert.match(await client.invoke('get_current_time',{timezone:'UTC'},signal,30000),/UTC/);
  }finally{await client.close();}
});
import {isolated} from './mcp/router.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
for(const server of ['filesystem','memory'])test('isolated '+server,{skip:process.env.STUDIO_MCP_TEST!=='1'&&'Docker opt-in required'},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'studio-mcp-test-'));
 const client=isolated(server,dir),signal=AbortSignal.timeout(180000);
 try{
   await writeFile(join(dir,'source.txt'),'test-source',{mode:0o444});
   console.log((await client.connect(signal,85000)).tools);
   if(server==='memory')assert.ok(await client.invoke('read_graph',{},signal,5000));
   else {
    assert.match(await client.invoke('read_file',{path:'/workspace/source.txt'},signal,5000),/test-source/);
    await assert.rejects(client.invoke('read_file',{path:'/etc/passwd'},signal,5000));
   }
 }finally{await client.close();await rm(dir,{recursive:true,force:true});}
});
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {git} from './source-control/git.mjs';
for(const service of ['git','playwright'])test('Docker isolated '+service,{skip:process.env.STUDIO_MCP_TEST!=='1'&&'Docker opt-in required'},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'studio-mcp-fixture-'));
 const isGit=service==='git';
 const args=isGit?['--mount','type=bind,source='+dir+',target=/workspace,readonly','mcp/git@sha256:ad6af958e79466a14b895891e772fdda28fdc12c06fff4a70637b66773303a2c','--repository','/workspace']:['mcp/playwright@sha256:8771dc4666e7c11440bfc6a0c6b00480e9a15b8891b45f29a52d7d995f8d1492'];
 const client=new Session(()=>new StdioClientTransport({command:'docker',args:['run','--rm','-i','--init','--pull=never','--network=none','--security-opt=no-new-privileges','--cpus=1','--memory=768m',...args],stderr:'ignore'}));
 const signal=AbortSignal.timeout(180000);
 try{
  if(isGit){
    await git(dir,['init','-b','main']);
    await git(dir,['commit','--allow-empty','-m','test-history']);
    await writeFile(join(dir,'fixture.txt'),'fixture');
  }
  await client.connect(signal,90000);
  const call=(name,args)=>client.invoke(name,args,signal,90000);
  if(isGit){
    assert.match(await call('git_status',{repo_path:'/workspace'}),/fixture.txt/);
    assert.match(await call('git_log',{repo_path:'/workspace',max_count:1}),/test-history/);
  }else assert.match(await call('browser_navigate',{url:'about:blank'}),/about:blank/);
 }finally{await client.close();await rm(dir,{recursive:true,force:true});}
});
