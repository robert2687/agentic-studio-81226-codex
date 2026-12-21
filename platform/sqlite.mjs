/**
 * Apply append-only, synchronous SQLite migrations. Each migration owns exactly
 * one version and commits its DDL and user_version together.
 */
export function migrate(db,name,steps){
  const readVersion=()=>db.prepare('PRAGMA user_version').get().user_version;
  while(true){
    db.exec('BEGIN IMMEDIATE');
    try{
      const version=readVersion();
      if(version<0||version>steps.length)throw Error('The '+name+' database requires a newer Studio version.');
      if(version===steps.length){
        db.exec('COMMIT');
        return version;
      }
      db.exec(steps[version]);
      db.exec('PRAGMA user_version='+(version+1));
      db.exec('COMMIT');
    }catch(error){
      if(db.isTransaction)db.exec('ROLLBACK');
      throw error;
    }
  }
}
