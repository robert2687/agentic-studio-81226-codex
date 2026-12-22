import { DatabaseSync } from 'node:sqlite';
import { serializeRows } from './sql.mjs';

process.once('message',({filename,readonly,operation,query,table})=>{
  let db;
  try{
    db=new DatabaseSync(filename,{readOnly:readonly,allowExtension:false});
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000;');
    let result;
    if(operation==='test')result=db.prepare('SELECT sqlite_version() AS version').get();
    if(operation==='tables')result=db.prepare("SELECT name,type FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 200").all();
    if(operation==='inspect'){
      const schema=db.prepare("SELECT name,type,sql FROM sqlite_schema WHERE name=? AND type IN ('table','view')").get(table);
      if(!schema)throw Error('Table or view not found.');
      result={schema:'main',table,definition:schema.sql,columns:db.prepare('SELECT name,type,"notnull" AS required,dflt_value AS default_value,pk AS primary_key FROM pragma_table_info(?)').all(table),
        relationships:db.prepare('SELECT "from" AS column_name,"table" AS target_table,"to" AS target_column FROM pragma_foreign_key_list(?)').all(table)};
    }
    if(operation==='query'){
      if(query.read){
        db.exec('PRAGMA query_only=ON');
        const statement=db.prepare('SELECT * FROM (\n'+query.sql+'\n) AS studio_query LIMIT 201');
        statement.setReadBigInts(true);
        result=serializeRows(statement.all());
      }else{
        const changed=db.prepare(query.sql).run();
        result={rows:[],affected:Number(changed.changes)};
      }
    }
    db.close();db=undefined;
    process.send({result},()=>process.disconnect());
  }catch(error){
    db?.close();
    process.send({error:error.message},()=>process.disconnect());
  }
});
