import {chromium} from 'playwright';
import {execute,normalize,zipFiles} from '../engine.mjs';
import {renderPreview} from '../prototype.mjs';
import {previewFullStack} from '../fullstack/generator.mjs';
import {mkdtemp,writeFile,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const runtime=String.raw`
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
const password=randomUUID();
const headers={'content-type':'application/json',authorization:'Basic '+Buffer.from('studio:'+password).toString('base64')};
const resource=JSON.parse(readFileSync('schema.json')).resources[0].id;
const url='http://127.0.0.1:3000/api/records/'+resource;
for(const phase of ['insert','restart']){
  const proc=spawn(process.execPath,['server.mjs'],{env:{APP_PASSWORD:password,APP_DATABASE:'/tmp/test.sqlite'}});
  try{
    await once(proc.stdout,'data',{signal:AbortSignal.timeout(6000)});
    assert.equal((await fetch(url)).status,401);
    if(phase==='insert'){
      for(const [data,status] of [[{},400],[{name:'Ada'},201]]){
        const res=await fetch(url,{headers,method:'POST',body:JSON.stringify(data)});
        assert.equal(res.status,status);
      }
    }
    const records=await (await fetch(url,{headers})).json();
    assert.equal(records[0].values.name,'Ada');
  }finally{if(proc.exitCode===null){proc.kill();await once(proc,'exit');}}
}
console.log('Authentication, validation, REST and SQLite restart passed');
`;
const browser=await chromium.launch();
const failures=[];
try{
  for(const [name,brief,full] of [
    ['calculator','Build a calculator with history'],
    ['tasks','Build a task manager with search and filters'],
    ['weather','Build a weather dashboard'],
    ['crm','Build a CRM with customers and leads',true],
    ['records','Build a full-stack records app with authentication',true]
  ]){
    const folder=await mkdtemp(join(tmpdir(),'generated-qa-'));
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(6000);
    page.on('pageerror',error=>failures.push(name+' '+error.name));
    try{
      const run={...normalize({brief,mode:'fast',buildType:full?'full-stack':'prototype'}),status:'running',events:[],tokens:0,completed:[]};
      const start=Date.now();
      await execute(run,new AbortController().signal);
      console.log(name,run.status,Date.now()-start,'ms',run.tokens,'tokens',run.events.filter(e=>e.text.includes('Repair ')).length,'repairs');
      assert.equal(run.status,'completed');
      assert.equal(zipFiles(run.files).readUInt32LE(0),0x04034b50);
      await chmod(folder,0o755);
      for(const [file,text] of Object.entries(run.files))await writeFile(join(folder,file),text,{mode:0o644});
      await page.setContent(full?previewFullStack(run.files):renderPreview(run.files));
      await page.locator('h1').waitFor();
      if(full){
        assert.ok(await page.locator('meter').count());
        if(name==='crm'){
          await page.getByRole('button',{name:'Leads'}).click();
          await page.locator('#collection-title').getByText('Leads').waitFor();
        }
        execFileSync('docker',['run','--rm','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--user','1000:1000','--cpus','1','--memory','256m','--pids-limit','64','--tmpfs','/tmp:size=32m','-v',folder+':/work:ro','-w','/work','agentic-studio:qa','node','--input-type=module','-e',runtime],{timeout:30000,stdio:'inherit'});
      }else{
        await page.goto(pathToFileURL(join(folder,'index.html')).href);
        if(name==='tasks'){
          await page.locator('[name=item]').fill('Alpha');
          await page.locator('[name=item]').press('Enter');
          await page.getByText('Edit',{exact:true}).click();
          await page.getByLabel('Rename task').fill('Beta');
          await page.getByText('Save',{exact:true}).click();
          await page.getByRole('button',{name:'Complete Beta'}).click();
          await page.reload();
          await page.locator('[data-filter=open]').click();
          assert.equal(await page.locator('li').count(),0);
          await page.locator('[data-filter=done]').click();
          await page.locator('[type=search]').fill('Alpha');
          assert.equal(await page.locator('li').count(),0);
          await page.locator('[type=search]').fill('Beta');
          await page.getByRole('button',{name:'Remove Beta'}).click();
          await page.reload();
          assert.equal(await page.locator('li').count(),0);
        }else if(name==='calculator'){
          await page.locator('[name=first]').fill('3');
          await page.locator('[name=second]').fill('4');
          await page.locator('[name=second]').press('Enter');
          await page.getByText('3 + 4 = 7').waitFor();
        }else{
          await page.context().setOffline(true);
          await page.locator('button').click();
          await page.getByText(/Weather unavailable/).waitFor();
          await page.context().setOffline(false);
          console.log('Offline recovery control enabled',await page.locator('button').isEnabled());
          await page.locator('button').click();
          await page.getByText(/°C/).waitFor({timeout:12000});
        }
      }
      console.log(name,'runtime passed');
    }catch(error){console.error(name,error.message.slice(0,200));failures.push(name);}
    finally{await page.close();await rm(folder,{recursive:true,force:true});}
  }
}finally{await browser.close();}
assert.deepEqual(failures,[]);
