import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {chromium} from 'playwright';
const browser=await chromium.launch();
try{
  for(const root of process.argv.slice(2).concat(process.cwd())){
    const dir=await mkdtemp(join(tmpdir(),'studio-bench-'));
    const low=root===process.cwd();
    const start=performance.now();
    const server=spawn(process.execPath,['server.mjs'],{cwd:root,env:{PATH:process.env.PATH,HOME:dir,STUDIO_LOW_RESOURCE:low?'1':'0',STUDIO_DATA_DIR:dir,PORT:'0'},stdio:['ignore','pipe','inherit']});
    try{
      const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(20000)});
      const url=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
      const startup=Math.round(performance.now()-start);
      const page=await browser.newPage();
      await page.goto(url);
      await page.locator('#dashboard-root .studio-widget').first().waitFor();
      const sizes=await page.evaluate(()=>performance.getEntriesByType('resource').filter(entry=>entry.name.endsWith('.js')).reduce((a,r)=>a+r.decodedBodySize,0));
      const stats=execFileSync('ps',['-o','rss=,%cpu=','-p',String(server.pid)],{encoding:'utf8'}).trim();
      console.log({low,startup,sizes,stats});
      await page.close();
    }finally{
      if(server.exitCode===null){server.kill();await once(server,'exit');}
      await rm(dir,{recursive:true,force:true});
    }
  }
}finally{await browser.close();}
