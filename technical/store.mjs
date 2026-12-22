import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../platform/sqlite.mjs';

const namespace='technical-studio:';
export function createTechnicalStore(filename,key=process.env.STUDIO_CREDENTIAL_KEY){
  const db=new DatabaseSync(filename);
  try{
    migrate(db,'Technical Studio',[`
      CREATE TABLE technical_profiles (id TEXT PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL, secret TEXT);
      CREATE TABLE technical_history (id TEXT PRIMARY KEY, kind TEXT NOT NULL, created TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX technical_history_kind ON technical_history(kind,created);
    `]);
  }catch(error){db.close();throw error;}
  const bytes=typeof key==='string'?Buffer.from(key,'base64'):null;
  const encryption=bytes?.length===32&&bytes.toString('base64').replace(/=+$/,'')===key.replace(/=+$/,'')?bytes:null;
  const select=db.prepare('SELECT * FROM technical_profiles WHERE kind=? AND id=?');
  const list=db.prepare('SELECT * FROM technical_profiles ORDER BY rowid');
  const write=db.prepare('INSERT INTO technical_profiles VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,secret=excluded.secret');
  const drop=db.prepare('DELETE FROM technical_profiles WHERE kind=? AND id=?');
  const append=db.prepare('INSERT INTO technical_history VALUES (?,?,?,?)');
  const history=db.prepare('SELECT data FROM technical_history WHERE kind=? ORDER BY rowid DESC LIMIT 50');
  const trim=db.prepare('DELETE FROM technical_history WHERE kind=? AND rowid NOT IN (SELECT rowid FROM technical_history WHERE kind=? ORDER BY rowid DESC LIMIT 500)');
  function mask(row){return {...JSON.parse(row.data),id:row.id,credential:Boolean(row.secret)};}
  function seal(id,secret){
    if(!encryption)throw Error('Set STUDIO_CREDENTIAL_KEY and restart Studio before storing credentials.');
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',encryption,iv);
    cipher.setAAD(Buffer.from(namespace+id));
    const data=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
    return [iv,cipher.getAuthTag(),data].map(buffer=>buffer.toString('base64')).join('.');
  }
  function unseal(row){
    if(!row.secret)return '';
    if(!encryption)throw Error('Restore the saved Studio credential key before using this connection.');
    try{
      const [iv,tag,data]=row.secret.split('.').map(value=>Buffer.from(value,'base64'));
      const cipher=createDecipheriv('aes-256-gcm',encryption,iv);
      cipher.setAAD(Buffer.from(namespace+row.id));cipher.setAuthTag(tag);
      return Buffer.concat([cipher.update(data),cipher.final()]).toString('utf8');
    }catch{throw Error('The saved connection credential could not be decrypted.');}
  }
  function requireRow(kind,id){
    const row=select.get(kind,id);
    if(!row)throw Object.assign(Error('Connection profile not found.'),{status:404});
    return row;
  }
  return {
    list:()=>list.all().map(row=>({...mask(row),kind:row.kind})),
    encryptionReady:Boolean(encryption),
    profile:(kind,id)=>mask(requireRow(kind,id)),
    connection(kind,id){
      const row=requireRow(kind,id);
      return {profile:mask(row),secret:unseal(row)};
    },
    save(kind,id,value,{secret,clear=false,binding}={}){
      const existing=id?requireRow(kind,id):null;
      if(secret!==undefined&&(typeof secret!=='string'||secret.length>4096||/[\x00-\x1f\x7f]/.test(secret)))throw Error('Enter a valid connection credential.');
      const previous=existing&&JSON.parse(existing.data);
      if(existing?.secret&&!secret&&!clear&&binding(previous)!==binding(value))throw Error('Replace or clear the credential before changing its connection target.');
      const identity=id??randomUUID();
      write.run(identity,kind,JSON.stringify(value),clear?null:secret?seal(identity,secret):existing?.secret??null);
      return mask(requireRow(kind,identity));
    },
    remove(kind,id){requireRow(kind,id);drop.run(kind,id);return {deleted:true};},
    history:kind=>history.all(kind).map(row=>JSON.parse(row.data)),
    record(kind,value){
      const item={id:randomUUID(),time:new Date().toISOString(),...value};
      append.run(item.id,kind,item.time,JSON.stringify(item));trim.run(kind,kind);
      return item;
    },
    close:()=>db.close()
  };
}
