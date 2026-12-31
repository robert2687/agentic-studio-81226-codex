import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import assert from 'node:assert/strict';

import {createSourceControl} from '../source-control/github.mjs';
import {createSettings} from '../settings/store.mjs';
const password=crypto.randomUUID();
const dir=await mkdtemp(join(tmpdir(),'studio-mcp-manager-'));
const settings=createSettings(':memory:');
const source=await createSourceControl({dir,settings,buildFiles:()=>null});
const readme=await readFile(new URL('../README.md',import.meta.url),'utf8');
await source.createStarter('Hosted test',{'README.md':readme});
source.close();settings.close();
const server=spawn(process.execPath,['server.mjs'],{env:{STUDIO_PUBLIC_HOST:'test.fra.prisma.build',STUDIO_BIND:'127.0.0.1',STUDIO_SETTINGS_PASSWORD:password,PATH:process.env.PATH,HOME:dir,STUDIO_DATA_DIR:dir,PORT:'0'},stdio:['ignore','pipe','inherit']});
let browser;
try{
  const lines=createInterface({input:server.stdout,signal:AbortSignal.timeout(20000)});
  let url;
  for await(const line of lines){
    url=line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if(url)break;
  }
  assert.ok(url,'Studio exited or did not report its loopback URL within 20 seconds');
  browser=await chromium.launch({executablePath:process.env.STUDIO_TEST_CHROMIUM||undefined});
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(12000);
  assert.equal((await page.request.get(url+'/api/settings/mcp/activity')).status(),401);
  assert.ok((await page.request.post(url+'/api/settings/session',{data:{password},headers:{Origin:url}})).ok());
  await page.goto(url+'/#settings/mcp');
  const panel=page.locator('.mcp-manager');
  const button=name=>panel.getByRole('button',{name,exact:true});

  await panel.getByText('Hosted MCP',{exact:true}).waitFor();
  await panel.getByLabel('New agent name').fill('Hosted reviewer');
  await button('Create MCP agent').click();
  await panel.getByText(/Hosted reviewer · review · Eligible/).click();
  await panel.getByLabel('Enable MCP').check();
  await panel.getByRole('checkbox',{name:/^time .*get_current_time/}).check();
  await panel.getByLabel('Hosted reviewer · time').check();
  await panel.getByRole('checkbox',{name:/^filesystem .*read_file/}).check();
  await panel.getByLabel('Hosted reviewer · filesystem').check();
  await button('Save MCP settings').click();
  await button('Run tool').waitFor();
  await page.reload();
  await button('Test Gateway').click();
  await panel.locator('.mcp-event').getByText('COMPLETED').first().waitFor();
  await panel.getByLabel('Agent and tool').selectOption({label:'Hosted reviewer · read_file'});
  await panel.getByLabel('Project source path').fill('README.md');
  await button('Run tool').click();
  await page.getByRole('button',{name:'Approve',exact:true}).click();
  await page.getByText('Untrusted MCP data · '+readme.slice(0,80)).first().waitFor();
  assert.deepEqual(errors,[]);
  console.log('Verified hosted agent creation, saved grants, UTC, approved file result and run routing.');
}finally{
  await browser?.close();
  if(server.exitCode===null){const done=once(server,'exit');server.kill();await done;}
  await rm(dir,{recursive:true,force:true});
}
