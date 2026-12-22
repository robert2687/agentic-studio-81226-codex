// Executed as the Node test reporter inside the disposable sandbox.
const line=(kind,data)=>JSON.stringify({kind,data})+'\n';
export default async function* reporter(events){
  for await(const {type,data} of events){
    if(type==='test:stdout'||type==='test:stderr'){
      yield line('log',{message:String(data.message??'').slice(0,4000)});
    }else if(type==='test:pass'||type==='test:fail'){
      const error=data.details?.error;
      let actual=error;
      for(let depth=0;depth<4&&actual?.cause instanceof Error;depth++)actual=actual.cause;
      yield line('case',{name:data.name,file:data.file==='/qa/browser.mjs'?data.name:data.file,line:data.line,passed:type==='test:pass',skip:Boolean(data.skip||data.todo),
        duration:data.details?.duration_ms,error:actual?.message??'',stack:actual?.stack??''});
    }else if(type==='test:summary'&&!data.file){
      yield line('summary',{counts:data.counts,duration:data.duration_ms});
    }else if(type==='test:coverage'&&data.summary?.totals){
      const totals=data.summary.totals;
      yield line('coverage',{lines:totals.coveredLinePercent,branches:totals.coveredBranchPercent,functions:totals.coveredFunctionPercent});
    }
  }
}
