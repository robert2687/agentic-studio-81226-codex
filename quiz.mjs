const banks={
  Geography:[
    ['Which city is the capital of Slovakia?','Bratislava','Prague','Budapest','Warsaw'],
    ['Which ocean is the largest?','Pacific','Atlantic','Indian','Arctic'],
    ['Where is Kyoto?','Japan','Thailand','China','South Korea'],
    ['Which river runs through Paris?','Seine','Rhine','Danube','Thames'],
    ['Which country contains Machu Picchu?','Peru','Mexico','Chile','Brazil']
  ],
  Science:[
    ['Which planet has the shortest year?','Mercury','Venus','Earth','Mars'],
    ['What is the chemical symbol for gold?','Au','Ag','Fe','Go'],
    ['Which gas makes up most of Earth’s atmosphere?','Nitrogen','Oxygen','Carbon dioxide','Argon'],
    ['How many bones are in a typical adult human skeleton?','206','108','302','154'],
    ['What is the basic unit of electrical resistance?','Ohm','Watt','Volt','Ampere']
  ]
};
export const quizIntent=text=>/\b(?:quiz(?:zes|master)?|trivia)\b/i.test(text);
export function quizPlan(text,fullStack,model){
  const count=Number(text.match(/\b(\d+)\s*[- ]?questions?\b/i)?.[1]??5);
  const seconds=Number(text.match(/\b(\d+)\s*[- ]?seconds?\b/i)?.[1]??(/timed|timer/i.test(text)?20:0));
  const title=(model?.title??text.match(/(?:named|called)\s+["“]?([\w -]+?)(?=\s+with\b|["”.\n]|$)/i)?.[1]??'Quizmaster');
  if(typeof title!=='string'||!title.trim()||title.length>72||count<1||count>20||seconds>300)throw Error('Use a short quiz title, 1–20 questions and a timer up to 300 seconds.');
  let questions;
  if(model){
    questions=model.questions;
    if(!Array.isArray(questions)||questions.length!==count||questions.some(row=>!Array.isArray(row)||row.length!==5||row.some(v=>typeof v!=='string'||!v.trim()||v.length>160)||new Set(row.slice(1).map(v=>v.trim().toLowerCase())).size!==4))throw Error('Expected '+count+' quiz questions with four distinct answers each.');
  }else if(/\bmaths?\b|arithmetic/i.test(text)){
    questions=Array.from({length:count},(_,i)=>{
      const a=i+3,b=i%7+2,n=a*b;
      return [a+' × '+b+' = ?',...[n,n+2,n-1,n+5].map(String)];
    });
  }else{
    questions=/geography|capitals/i.test(text)?banks.Geography:/science/i.test(text)?banks.Science:Object.values(banks).flat();
    if(count>questions.length)throw Error('This built-in question bank has '+questions.length+' questions. Reduce the count or choose a configured model.');
  }
  const spec={kind:'quiz',title:title.trim(),summary:'Multiple choice · '+count+' questions'+(seconds?' · '+seconds+' seconds each':''),questions,count,seconds,fullStack};
  if(fullStack)spec.resources=[{id:'scores',label:'Scores',fields:['points','total'].map(id=>({id,label:id,type:'number',required:true}))}];
  return spec;
}

function play(spec){
  const byId=id=>document.getElementById(id);
  const shuffle=items=>{
    const a=items.slice();
    for(let i=a.length-1;i>0;i--){
      const j=Math.floor(Math.random()*(i+1));
      [a[i],a[j]]=[a[j],a[i]];
    }
    return a;
  };
  const button=(label,fn)=>{
    const b=document.createElement('button');
    b.textContent=label;b.onclick=fn;
    return b;
  };
  const actions=byId('actions'),prompt=byId('prompt'),feedback=byId('feedback');
  let round,index,points,timer,best=0;
  const remote=spec.fullStack&&!document.body.hasAttribute('data-preview');
  function start(){
    round=shuffle(spec.questions).slice(0,spec.count);
    index=points=0;
    question();
  }
  function question(){
    const [text,...answers]=round[index];
    prompt.textContent=text;
    byId('progress').value=index;
    byId('step').textContent='Question '+(index+1)+' / '+round.length;
    feedback.textContent='';
    let locked=false,left=spec.seconds;
    const answer=value=>{
      if(locked)return;
      locked=true;clearInterval(timer);
      if(value===answers[0])points++;
      feedback.textContent=value===answers[0]?'Correct!':(value?'Incorrect. ':'Time’s up. ')+'Answer: '+answers[0];
      byId('progress').value=index+1;
      for(const b of actions.children){
        b.disabled=true;
        if(b.textContent===answers[0])b.className='correct';
        else if(b.textContent===value)b.className='wrong';
      }
      const next=button(index+1===round.length?'See results':'Next question',()=>++index===round.length?finish():question());
      actions.append(next);next.focus();
    };
    actions.replaceChildren(...shuffle(answers).map(value=>button(value,()=>answer(value))));
    actions.firstChild.focus();
    if(left){
      feedback.textContent=left+' seconds';
      timer=setInterval(()=>{if(--left===0)answer(null);else feedback.textContent=left+' seconds';},1000);
    }
  }
  async function finish(){
    actions.replaceChildren();
    byId('step').textContent='Round complete';
    prompt.textContent=points+' / '+round.length+' correct';
    best=Math.max(best,points);
    feedback.textContent='Best this session · '+best;
    if(remote){
      try{
        const res=await fetch('/api/records/scores',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({points,total:round.length}),signal:AbortSignal.timeout(5000)});
        if(!res.ok)throw Error();
        feedback.textContent+=' · Score saved';
      }catch{feedback.textContent+=' · Could not save score';}
    }
    actions.append(button('Play again',start));actions.firstChild.focus();
  }
  actions.append(button('Start quiz',start));
}

export function quizFiles(spec,color){
  const title=spec.title.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const policy=spec.fullStack?'':`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'">`;
  return {
    'index.html':`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${policy}<title>${title}</title><link rel="stylesheet" href="style.css"></head><body><main><h1>${title}</h1><p id="step">${spec.summary}</p><progress id="progress" max="${spec.count}" value="0"></progress><h2 id="prompt" aria-live="polite">Ready to play?</h2><p id="feedback" role="status"></p><div id="actions"></div></main><script defer src="app.js"></script></body></html>`,
    'app.js':'('+play.toString()+')('+JSON.stringify(spec).replaceAll('<','\\u003c')+');',
    'style.css':`*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;background:radial-gradient(ellipse at top left,#352a62,#101025 70%);font:16px/1.5 system-ui;color:#fafaff;padding:18px}main{width:min(100%,620px);min-width:0;overflow-wrap:anywhere;padding:clamp(20px,5vw,44px);border:1px solid #44435e;background:#1a1b33;border-radius:26px;box-shadow:0 24px 70px #08071866}h1{font-size:clamp(28px,6vw,46px);margin:0;letter-spacing:-.05em}h2{font-size:clamp(22px,4vw,30px);line-height:1.2}p{color:#c7c7ed}progress{width:100%;accent-color:${color}}#actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:12px}button{font:inherit;font-weight:650;cursor:pointer;padding:16px;border:1px solid #575775;border-radius:14px;background:#2b2c49;color:white}button:last-child:nth-child(odd){grid-column:1/-1;background:${color}}button:enabled:hover{border-color:white;filter:brightness(1.2)}button:disabled{cursor:default}.correct{background:#08644e}.wrong{background:#973549}`
  };
}
