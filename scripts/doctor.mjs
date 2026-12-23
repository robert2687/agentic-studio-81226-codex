import {spawnSync} from 'node:child_process';
const [major,minor]=process.versions.node.split('.').map(Number);
console.log(process.platform,process.arch,process.version);
if(major<22||major===22&&minor<15)process.exitCode=1;
for(const args of [['npm','-v'],['git','--version'],['docker','version','--format','{{.Server.Version}}'],['docker','compose','version']]){
  const result=spawnSync(args[0],args.slice(1),{encoding:'utf8',timeout:5000});
  console.log(args[0],result.status===0?result.stdout.trim():'unavailable');
  if(result.status!==0&&args[0]!=='docker')process.exitCode=1;
}
for(const [service,path] of [['Studio','http://127.0.0.1:4173/api/ready'],['Ollama','http://127.0.0.1:11434/api/tags']]){
  try{const response=await fetch(path,{signal:AbortSignal.timeout(3000)});console.log(service,response.status);await response.body.cancel();}
  catch{console.log(service,'not reachable');}
}
