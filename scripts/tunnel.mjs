import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { stringify } from 'yaml';
import { tunnelConfig } from '../platform/cloudflare.mjs';

const binary=existsSync('.cloudflare-tools/cloudflared')?'./.cloudflare-tools/cloudflared':'cloudflared';
const config=tunnelConfig(process.env,homedir());
await access(config['credentials-file']);
const dir=await mkdtemp(join(tmpdir(),'studio-tunnel-'));
try{
  const path=join(dir,'config.yml');
  await writeFile(path,stringify(config),{mode:0o600});
  function run(...args){
    const result=spawnSync(binary,['tunnel','--config',path,...args],{
      stdio:'inherit',env:{HOME:homedir(),PATH:process.env.PATH}
    });
    if(result.error)throw result.error;
    if(result.status!==0)throw Error('cloudflared failed.');
  }
  run('ingress','validate');
  if(process.argv.includes('--run')){
    const {hostname,service}=config.ingress[0];
    const res=await fetch(service+'/api/health',{signal:AbortSignal.timeout(5000)});
    if(!res.ok||(await res.json()).publicHost!==hostname)throw Error('Start the configured origin with npm run start:cloudflare first.');
    run('run',config.tunnel);
  }
}finally{await rm(dir,{recursive:true,force:true});}
