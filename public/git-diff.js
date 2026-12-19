export function parsePatch(patch) {
  const hunks=[];
  let hunk,oldLine=0,newLine=0;
  for(const text of patch.split('\n')){
    if(text.startsWith('diff --git ')){
      hunk={title:text.slice(11),rows:[],metadata:[]};
      hunks.push(hunk);continue;
    }
    const header=/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(text);
    if(header){
      if(!hunk){hunk={title:'Changes',rows:[],metadata:[]};hunks.push(hunk);}
      oldLine=Number(header[1]);newLine=Number(header[2]);
      hunk.rows.push({kind:'hunk',text});
    }else if(hunk?.rows.length && [' ','+','-'].includes(text[0])){
      const kind=text[0]==='+'?'added':text[0]==='-'?'removed':'context';
      hunk.rows.push({kind,text:text.slice(1),old:kind==='added'?null:oldLine++,new:kind==='removed'?null:newLine++});
    }else if(hunk&&text) hunk.metadata.push(text);
  }
  return hunks;
}

export function pairedRows(rows) {
  const result=[];
  for(let i=0;i<rows.length;){
    const row=rows[i];
    if(!['removed','added'].includes(row.kind)){result.push({shared:row});i++;continue;}
    const removed=[],added=[];
    while(i<rows.length && ['removed','added'].includes(rows[i].kind)){
      const change=rows[i++];
      (change.kind==='removed'?removed:added).push(change);
    }
    for(let n=0;n<Math.max(removed.length,added.length);n++){
      result.push({left:removed[n],right:added[n],modified:Boolean(removed[n]&&added[n])});
    }
  }
  return result;
}
