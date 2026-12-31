import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import assert from 'node:assert/strict';

const hosted=process.argv.includes('--hosted');
const password=crypto.randomUUID();
const dir=await mkdtemp(join(tmpdir(),'studio-mcp-manager-'));
const server=spawn(process.execPath,['server.mjs'],{env:{...(hosted?{STUDIO_CONTAINER:'1',STUDIO_BIND:'127.0.0.1',STUDIO_SETTINGS_PASSWORD:password}:{}),PATH:process.env.PATH,HOME:process.env.STUDIO_MCP_TEST==='1'?process.env.HOME:dir,STUDIO_DATA_DIR:dir,PORT:'0'},stdio:['ignore','pipe','inherit']});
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
  if(hosted)assert.ok((await page.request.post(url+'/api/settings/session',{data:{password},headers:{Origin:url}})).ok());
  await page.goto(url+'/#settings/mcp');
  const panel=page.locator('.mcp-manager');
  const button=name=>panel.getByRole('button',{name,exact:true});
  if(hosted){
    await panel.getByText('Read-only workspace',{exact:true}).waitFor();
    await panel.getByText('get_current_time',{exact:true}).waitFor();
    assert.equal(await panel.locator('input').count(),0);
    assert.equal(await button('Test Gateway').count(),0);
    assert.equal(await button('Save MCP settings').count(),0);
    await button('Refresh').click();
    await panel.getByText('Server catalog',{exact:true}).waitFor();
  }else{
    await button('Save MCP settings').waitFor();
    assert.ok(await button('Test Gateway').isDisabled());
  }
  for(const width of [1280,768,390]){
    await page.setViewportSize({width,height:820});
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Overflow at '+width);
  }
  if(!hosted){
    await page.setViewportSize({width:1280,height:820});
    await panel.getByLabel('Enable MCP').check();
    await panel.getByRole('checkbox',{name:/^time .*get_current_time/}).check();
    const timeout=panel.getByRole('spinbutton',{name:/Timeout/});
    let writes=0;
    page.on('request',req=>{if(req.method()==='PUT'&&req.url().endsWith('/mcp'))writes++;});
    await timeout.fill('121');
    await button('Save MCP settings').click();
    assert.equal(await timeout.evaluate(el=>el.validity.valid),false);
    const saved=await (await page.request.get(url+'/api/settings/mcp')).json();
    assert.equal(writes,0);
    assert.notEqual(saved.config.timeout,121);
    await timeout.fill('60');
    const response=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/mcp'));
    await button('Save MCP settings').click();
    assert.ok((await response).ok());
    await page.reload();
    await button('Save MCP settings').waitFor();
    assert.equal(await timeout.inputValue(),'60');
    assert.ok(await button('Test Gateway').isEnabled());
    assert.equal((await page.request.get(url+'/api/settings/mcp/activity')).status(),200);
    if(process.env.STUDIO_MCP_TEST==='1'){
      const probe=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/mcp'),{timeout:75000});
      await button('Test Gateway').click();
      assert.ok((await probe).ok(),'Docker clock probe failed');
      await panel.locator('.mcp-event').getByText('COMPLETED').first().waitFor();
      await panel.getByLabel('Filter MCP history').selectOption('issues');
      assert.equal(await panel.locator('.mcp-event').count(),0);
      console.log('Live Docker Gateway probe and execution filter passed.');
    }
  }
  await page.context().clearCookies();
  await panel.getByText('Session expired',{exact:true}).waitFor();
  assert.equal(await panel.locator('.mcp-event').count(),0);
  if(!hosted){
    await button('Reconnect').click();
    await button('Save MCP settings').waitFor();
  }
  assert.deepEqual(errors,[]);
  console.log(hosted?'Read-only catalog, layout and session expiry passed.':'Manager route, authorization, responsive layout, validation and persistence passed.');
}finally{
  await browser?.close();
  if(server.exitCode===null){const done=once(server,'exit');server.kill();await done;}
  await rm(dir,{recursive:true,force:true});
}
