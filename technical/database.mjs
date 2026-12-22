import { fork } from 'node:child_process';
import { mkdir, lstat, open } from 'node:fs/promises';
import { connect as socket } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import mysql from 'mysql2/promise';
import { classifySql, serializeRows } from './sql.mjs';
import { hostName, loopback, resolveHost } from './network.mjs';
import { label } from './api-client.mjs';
import { sanitize } from '../quality/diagnostics.mjs';

const worker=fileURLToPath(new URL('./sqlite-worker.mjs',import.meta.url));
const sqliteName=/^[a-z0-9][a-z0-9._-]{0,100}\.(?:sqlite3?|db)$/i;
const databaseValue=(value,name)=>{
  if(typeof value!=='string'||!value.trim()||value.length>120||/[\x00-\x1f\x7f]/.test(value))throw Error('Enter a valid '+name+'.');
  return value.trim();
};
export function databaseProfile(body){
  const engine=body.engine;
  if(!['sqlite','postgres','mysql'].includes(engine))throw Error('Choose a supported database driver.');
  const profile={name:label(body.name),engine,readOnly:body.readOnly!==false};
  if(engine==='sqlite'){
    if(typeof body.file!=='string'||!sqliteName.test(body.file))throw Error('Use a managed filename such as project.sqlite.');
    return {...profile,file:body.file};
  }
  const host=hostName(body.host);
  const port=Number(body.port|| (engine==='postgres'?5432:3306));
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Enter a valid database port.');
  if(body.tls===false&&!loopback(host))throw Error('Public database connections require verified TLS.');
  return {...profile,host,port,database:databaseValue(body.database,'database name'),username:databaseValue(body.username,'username'),
    tls:!loopback(host)||body.tls===true};
}
export function dbBinding(value){
  return value.engine==='sqlite'?'sqlite:'+value.file:[value.engine,value.host,value.port,value.database,value.username,value.tls].join(':');
}
async function localFile(directory,name,{create=false,contents}={}){
  if(!sqliteName.test(name))throw Error('Choose a managed SQLite filename.');
  const path=join(directory,name);
  const status=await lstat(path).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
  if(status&&(!status.isFile()||status.isSymbolicLink()))throw Error('Use a regular SQLite file in the managed database directory.');
  if(create){
    if(status)throw Error('A database with that filename already exists.');
    const file=await open(path,'wx',0o600);
    try{if(contents)await file.writeFile(contents);}
    finally{await file.close();}
  }else if(!status)throw Error('Create or import this SQLite file first.');
  return path;
}
function sqliteOperation(options){
  return new Promise((resolve,reject)=>{
    const process=fork(worker,[],{env:{},execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
    const timer=setTimeout(()=>{process.kill('SIGKILL');reject(Error('SQLite operation exceeded 8 seconds.'));},8000);
    process.once('message',message=>{clearTimeout(timer);if(message.error)reject(Error(message.error));else resolve(message.result);});
    process.once('error',error=>{clearTimeout(timer);reject(error);});
    process.once('exit',()=>{clearTimeout(timer);reject(Error('The SQLite worker stopped before returning a result.'));});
    process.send(options);
  });
}
async function connected(profile,password,action){
  const address=await resolveHost(profile.host);
  if(profile.engine==='postgres'){
    const client=new pg.Client({host:address,port:profile.port,user:profile.username,password:()=>password,database:profile.database,
      connectionTimeoutMillis:5000,query_timeout:6500,statement_timeout:5000,lock_timeout:5000,
      ssl:profile.tls?{rejectUnauthorized:true,servername:profile.host,checkServerIdentity:(_host,cert)=>checkServerIdentity(profile.host,cert)}:false});
    try{
      await client.connect();
      return await action(async(sql,args=[])=>{const outcome=await client.query(sql,args);return {rows:outcome.rows,affected:outcome.rowCount};});
    }finally{await client.end().catch(()=>{});}
  }
  const client=await mysql.createConnection({host:profile.host,port:profile.port,user:profile.username,password,database:profile.database,
    connectTimeout:5000,multipleStatements:false,stream:()=>socket({host:address,port:profile.port}),
    ssl:profile.tls?{rejectUnauthorized:true,verifyIdentity:true}:undefined});
  try{
    await client.query({sql:'SET SESSION innodb_lock_wait_timeout=5',timeout:6500});
    await client.query({sql:'SET SESSION lock_wait_timeout=5',timeout:6500});
    await client.query({sql:'SET SESSION MAX_EXECUTION_TIME=5000',timeout:6500});
    return await action(async(sql,args=[])=>{
      const [rows]=await client.query({sql,values:args,timeout:6500});
      return {rows:Array.isArray(rows)?rows:[],affected:rows.affectedRows??0};
    });
  }finally{client.destroy();}
}

async function remoteOperation(profile,secret,operation,query,table,schema){
  const postgres=profile.engine==='postgres';
  return connected(profile,secret,async exec=>{
    if(operation==='test')return (await exec('SELECT version() AS version')).rows[0];
    if(operation==='tables'){
      return (await exec(postgres
        ?"SELECT table_schema AS schema,table_name AS name,table_type AS type FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY table_schema,table_name LIMIT 200"
        :"SELECT TABLE_SCHEMA AS `schema`,TABLE_NAME AS name,TABLE_TYPE AS type FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME LIMIT 200")).rows;
    }
    if(operation==='inspect'){
      const columnSql=postgres
        ?'SELECT column_name AS name,data_type AS type,is_nullable,column_default FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position'
        :'SELECT COLUMN_NAME AS name,DATA_TYPE AS type,IS_NULLABLE AS is_nullable,COLUMN_DEFAULT AS column_default,COLUMN_KEY AS column_key FROM information_schema.columns WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY ORDINAL_POSITION';
      const here=postgres?(schema||'public'):profile.database;
      const columns=(await exec(columnSql,[here,table])).rows;
      if(!columns.length)throw Error('Table or view not found.');
      const foreign=postgres?`SELECT local.attname AS column_name,target_ns.nspname AS target_schema,
        target.relname AS target_table,target_col.attname AS target_column
        FROM pg_catalog.pg_constraint c
        JOIN pg_catalog.pg_class src ON src.oid=c.conrelid
        JOIN pg_catalog.pg_namespace src_ns ON src_ns.oid=src.relnamespace
        JOIN pg_catalog.pg_class target ON target.oid=c.confrelid
        JOIN pg_catalog.pg_namespace target_ns ON target_ns.oid=target.relnamespace
        JOIN LATERAL generate_subscripts(c.conkey,1) ord(n) ON true
        JOIN pg_catalog.pg_attribute local ON local.attrelid=src.oid AND local.attnum=c.conkey[ord.n]
        JOIN pg_catalog.pg_attribute target_col ON target_col.attrelid=target.oid AND target_col.attnum=c.confkey[ord.n]
        WHERE c.contype='f' AND src_ns.nspname=$1 AND src.relname=$2`
        :`SELECT COLUMN_NAME AS column_name,REFERENCED_TABLE_SCHEMA AS target_schema,REFERENCED_TABLE_NAME AS target_table,
          REFERENCED_COLUMN_NAME AS target_column FROM information_schema.KEY_COLUMN_USAGE
          WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND REFERENCED_TABLE_NAME IS NOT NULL`;
      return {schema:here,table,columns,relationships:(await exec(foreign,[here,table])).rows};
    }
    if(query.read){
      await exec(postgres?'BEGIN READ ONLY':'START TRANSACTION READ ONLY');
      try{return serializeRows((await exec('SELECT * FROM (\n'+query.sql+'\n) AS studio_query LIMIT 201')).rows);}
      finally{await exec('ROLLBACK').catch(()=>{});}
    }
    const result=await exec(query.sql);
    return {rows:[],affected:result.affected};
  });
}
export async function databaseService(store,directory){
  await mkdir(directory,{recursive:true,mode:0o700});
  const metadata=await lstat(directory);
  if(!metadata.isDirectory()||metadata.isSymbolicLink())throw Error('The managed database location must be a regular directory.');
  return {
    async importFile(body){
      if(typeof body.contents!=='string'||body.contents.length>12_000_000||!/^[a-z0-9+/]+={0,2}$/i.test(body.contents))throw Error('Choose a SQLite database under 9 MB.');
      const data=Buffer.from(body.contents,'base64');
      if(!data.subarray(0,16).equals(Buffer.from('SQLite format 3\u0000')))throw Error('The selected file is not a SQLite database.');
      await localFile(directory,body.file,{create:true,contents:data});
      return {file:body.file};
    },
    async save(body,id){
      const profile=databaseProfile(body);
      if(profile.engine==='sqlite')await localFile(directory,profile.file,{create:body.create===true});
      return store.save('database',id,profile,{secret:profile.engine==='sqlite'?undefined:body.password,
        clear:profile.engine==='sqlite'||body.clear===true,binding:dbBinding});
    },
    async action(id,operation,body={}){
      const {profile,secret}=store.connection('database',id);
      let query;
      if(operation==='query'){
        query=classifySql(body.sql);
        if(!query.read&&profile.readOnly)throw Error('This profile is read-only.');
        if(!query.read&&body.confirm!==true)throw Error('Review and explicitly approve this database write.');
      }
      const table=operation==='inspect'?databaseValue(body.table,'table name'):undefined;
      const schema=body.schema?databaseValue(body.schema,'schema name'):undefined;
      let result;
      try{
        if(profile.engine==='sqlite'){
          const filename=await localFile(directory,profile.file);
          result=await sqliteOperation({filename,readonly:profile.readOnly||!query||query.read,operation,query,table});
        }else result=await remoteOperation(profile,secret,operation,query,table,schema);
      }catch(error){
        const message=secret?String(error.message).split(secret).join('[redacted]'):error.message;
        throw Error(sanitize(message,300)||'Database operation failed.');
      }
      if(query?.migration)store.record('migration',{profile:id,engine:profile.engine,command:query.command});
      return {result};
    }
  };
}
