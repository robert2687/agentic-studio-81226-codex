const disallowed=new Set('ATTACH DETACH PRAGMA VACUUM LOAD LOAD_EXTENSION COPY GRANT REVOKE INSTALL DO EXECUTE PREPARE CALL OUTFILE DUMPFILE DBLINK PG_READ_FILE PG_READ_BINARY_FILE PG_LS_DIR LO_IMPORT LO_EXPORT WRITEFILE READFILE LOAD_FILE PG_TERMINATE_BACKEND PG_CANCEL_BACKEND PG_RELOAD_CONF PG_READ_SERVER_FILES PG_WRITE_SERVER_FILES PG_EXECUTE_SERVER_PROGRAM PG_LOGDIR_LS PG_LS_LOGDIR PG_LS_WALDIR SET_CONFIG'.split(' '));
const writes=new Set(['INSERT','UPDATE','DELETE','CREATE','ALTER','DROP','TRUNCATE','RENAME']);
const ddl=new Set(['CREATE','ALTER','DROP','TRUNCATE','RENAME']);

export function classifySql(value){
  if(typeof value!=='string'||value.length>24000||!value.trim()||value.includes('\0'))throw Error('Enter one SQL statement under 24,000 characters.');
  // Restrict the editor to one statement. Strip portable comments and
  // quoted literals before checking the SQL command and capability words.
  if(/\/\*!|\/\*M!|\\|\$(?:[a-z_][\w]*\$|\$)/i.test(value))throw Error('Executable comments, escape sequences, and dollar quoting are unsupported.');
  const tokens=[];
  let end=-1;
  for(let i=0;i<value.length;){
    const char=value[i],next=value[i+1];
    if(/\s/.test(char)){i++;continue;}
    if(char==='-'&&next==='-'||char==='#'){
      const stop=value.indexOf('\n',i);i=stop<0?value.length:stop+1;continue;
    }
    if(char==='/'&&next==='*'){
      const stop=value.indexOf('*/',i+2);
      if(stop<0||value.slice(i+2,stop).includes('/*'))throw Error('Use a complete, non-nested SQL comment.');
      i=stop+2;continue;
    }
    if(end>=0)throw Error('Run exactly one SQL statement.');
    if(char===';'){end=i;i++;continue;}
    if(["'",'"','`','['].includes(char)){
      const quote=char==='['?']':char;
      const start=i++;
      let closed=false;
      while(i<value.length){
        if(value[i]===quote){
          if(value[i+1]===quote){i+=2;continue;}
          i++;closed=true;break;
        }
        i++;
      }
      if(!closed)throw Error('Close the quoted SQL value.');
      if(char!=="'"){
        const name=value.slice(start+1,i-1).toUpperCase();
        if(disallowed.has(name)||name.startsWith('PG_READ_'))throw Error('This SQL capability is unavailable in Studio.');
      }
      continue;
    }
    const match=/^[a-z_][a-z0-9_$]*/i.exec(value.slice(i));
    if(match){tokens.push(match[0].toUpperCase());i+=match[0].length;}
    else i++;
  }
  const [command,object]=tokens;
  if(tokens.some(word=>disallowed.has(word)||word.startsWith('PG_READ_')||word.startsWith('DBLINK')||word.startsWith('PG_FILE_')))throw Error('This SQL capability is unavailable in Studio.');
  if(['SELECT','WITH'].includes(command)){
    if(tokens.includes('INTO')||tokens.some(word=>writes.has(word)))throw Error('Use a separate, explicitly reviewed write statement.');
    return {read:true,command,sql:(end>=0?value.slice(0,end):value).trim()};
  }
  if(command==='INSERT'&&object!=='INTO')throw Error('Use INSERT INTO for an insert.');
  if(!writes.has(command))throw Error('Only SELECT and ordinary table data or schema statements are supported.');
  if(ddl.has(command)&&!['TABLE','INDEX','UNIQUE'].includes(object))throw Error('Schema changes are restricted to tables and indexes.');
  if(command==='CREATE'&&object==='UNIQUE'&&tokens[2]!=='INDEX')throw Error('Only unique indexes are supported here.');
  return {read:false,command,sql:(end>=0?value.slice(0,end):value).trim(),migration:ddl.has(command)};
}

export function serializeRows(rows){
  const limited=rows.slice(0,200);
  let bytes=0;
  const result=[];
  for(const row of limited){
    const safe=Object.fromEntries(Object.entries(row).map(([name,value])=>[
      name,typeof value==='bigint'?String(value):value instanceof Uint8Array?'[binary '+value.byteLength+' bytes]':
        typeof value==='string'?value.slice(0,5000):value
    ]));
    const encoded=JSON.stringify(safe);
    bytes+=Buffer.byteLength(encoded);
    if(bytes>750_000)break;
    result.push(safe);
  }
  return {rows:result,truncated:rows.length>result.length};
}
