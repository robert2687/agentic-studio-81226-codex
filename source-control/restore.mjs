import {filePath} from './git.mjs';

// Restore source into a fresh workspace. Never accept repository paths, remotes
// or account associations from the backup.
export async function restoreSource(service,body){
  const {name,files,confirm,version}=body??{};
  if(confirm!==true||version!==1||typeof name!=='string'||!name.trim()||name.length>100||
    !files||typeof files!=='object'||Array.isArray(files))throw Error('Confirm a valid Studio source backup.');
  const entries=Object.entries(files);
  if(!entries.length||entries.length>500)throw Error('Choose a project with 1 to 500 source files.');
  for(const [path,value] of entries){
    filePath(path);
    if(/(^|\/)(\.env[^/]*|\.gitconfig|\.npmrc|\.ssh|node_modules|[^/]*\.(pem|key|p12|pfx))(\/|$)/i.test(path)||
       typeof value!=='string'||value.includes('\0')||Buffer.byteLength(value)>1_500_000)
      throw Error('Remove private configuration, dependencies, binary or oversized files.');
  }
  const project=await service.createStarter(name.trim(),files);
  return {id:project.id,count:entries.length};
}
