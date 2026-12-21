const key='agentic-appearance-v1';
export const appearanceDefaults={
  theme:'dark',accent:'purple',custom:'#a99bff',font:'mono',size:14,lineHeight:1.55,
  wrap:true,numbers:true,minimap:false,syntax:true,viewport:'desktop',width:1024,height:650
};
const palette={purple:'#a99bff',blue:'#8cbaff',green:'#80d6ad'};
const fonts={mono:'ui-monospace, SFMono-Regular, Menlo, monospace',menlo:'Menlo, Monaco, monospace',courier:'"Courier New", monospace',system:'system-ui, sans-serif'};
const chosen=(value,values,fallback)=>values.includes(value)?value:fallback;
const bounded=(value,min,max,fallback)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
export function validateAppearance(value={}){
  const defaults=appearanceDefaults;
  const boolean=name=>typeof value[name]==='boolean'?value[name]:defaults[name];
  return {
    theme:chosen(value.theme,['dark','light','system'],defaults.theme),
    accent:chosen(value.accent,[...Object.keys(palette),'custom'],defaults.accent),
    custom:/^#[0-9a-f]{6}$/i.test(value.custom)?value.custom:defaults.custom,
    font:chosen(value.font,Object.keys(fonts),defaults.font),
    size:bounded(value.size,10,26,defaults.size),
    lineHeight:bounded(value.lineHeight,1.1,2.4,defaults.lineHeight),
    wrap:boolean('wrap'),numbers:boolean('numbers'),minimap:boolean('minimap'),syntax:boolean('syntax'),
    viewport:chosen(value.viewport,['desktop','tablet','mobile','custom'],defaults.viewport),
    width:bounded(value.width,240,1920,defaults.width),height:bounded(value.height,280,1400,defaults.height)
  };
}
let current={...appearanceDefaults};
let storage;
let scheme;
function apply(){
  const root=document.documentElement;
  root.dataset.studioTheme=current.theme==='system'?(scheme.matches?'light':'dark'):current.theme;
  root.dataset.studioAccent=current.accent;
  root.style.setProperty('--studio-accent',current.accent==='custom'?current.custom:palette[current.accent]);
  root.style.setProperty('--editor-font',fonts[current.font]);
  root.style.setProperty('--editor-font-size',current.size+'px');
  root.style.setProperty('--editor-line-height',String(current.lineHeight));
  const width={mobile:390,tablet:768,custom:current.width}[current.viewport];
  root.style.setProperty('--studio-preview-width',width?width+'px':'100%');
  root.style.setProperty('--studio-preview-height',current.viewport==='custom'?current.height+'px':current.viewport==='mobile'?'680px':current.viewport==='tablet'?'690px':'520px');
  root.dataset.studioPreview=current.viewport;
  document.dispatchEvent(new Event('studio-appearance'));
}
export function initAppearance(adapter){
  storage=adapter;
  scheme=matchMedia('(prefers-color-scheme: light)');
  try{current=validateAppearance(JSON.parse(storage.read(key)??'{}')??{});}catch{}
  scheme.addEventListener('change',()=>{if(current.theme==='system')apply();});
  apply();
}
export const appearance=()=>({...current});
export function saveAppearance(updates){
  current=validateAppearance({...current,...updates});
  apply();
  return storage.write(key,JSON.stringify(current));
}

function codeTokens(value){
  const parts=value.split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/[^\n]*|\b(?:const|let|function|return|class|async|await|import|from|export|if|else|true|false|null|SELECT|INSERT|CREATE|WHERE)\b)/g);
  return parts.map((part,index)=>{
    if(index%2===0) return document.createTextNode(part);
    const span=document.createElement('span');
    span.className=part.startsWith('//')?'editor-comment':/^["']/.test(part)?'editor-string':'editor-keyword';
    span.textContent=part;
    return span;
  });
}
export function enhanceEditor(textarea){
  const shell=document.createElement('div');shell.className='studio-editor-shell';
  const lines=document.createElement('pre');lines.className='studio-editor-lines';lines.setAttribute('aria-hidden','true');
  const column=document.createElement('div');column.className='studio-editor-main';
  const mirror=document.createElement('pre');mirror.className='studio-editor-mirror';mirror.setAttribute('aria-hidden','true');
  const minimap=document.createElement('canvas');minimap.className='studio-editor-minimap';minimap.setAttribute('aria-hidden','true');
  const nav=document.createElement('button');nav.type='button';nav.className='studio-editor-map-control';nav.setAttribute('aria-label','Use arrow keys to navigate the editor minimap');nav.append(minimap);
  column.append(mirror,textarea);shell.append(lines,column,nav);
  let frame=0;
  function paint(){
    if(!shell.isConnected)return;
    const value=textarea.value;
    const textLines=value.split('\n');
    shell.classList.toggle('editor-highlight',current.syntax);
    shell.classList.toggle('editor-wrap',current.wrap);
    lines.hidden=!current.numbers;
    nav.hidden=!current.minimap;
    textarea.wrap=current.wrap?'soft':'off';
    mirror.replaceChildren(...(current.syntax?codeTokens(value):[document.createTextNode(value)]),document.createTextNode('\n'));
    const lineHeight=current.size*current.lineHeight;
    if(current.numbers){
      const labels=[];
      const diagnostics=new Map(JSON.parse(textarea.dataset.editorDiagnostics??'[]'));
      const width=Math.max(1,textarea.clientWidth-20);
      let offset=0;
      const ctx=minimap.getContext('2d');
      if(ctx) ctx.font=current.size+'px '+getComputedStyle(textarea).fontFamily;
      for(const [index,line] of textLines.slice(0,20000).entries()){
        const label=document.createElement('span');label.textContent=String(index+1);
        label.style.top=offset*lineHeight+'px';
        const severity=diagnostics.get(index+1);
        if(severity)label.dataset.diagnostic=severity;
        labels.push(label);
        offset+=current.wrap&&ctx?Math.max(1,Math.ceil(ctx.measureText(line).width/width)):1;
      }
      lines.replaceChildren(...labels);
    }
    if(current.minimap){
      const ctx=minimap.getContext('2d');
      minimap.width=56;minimap.height=160;
      if(ctx){
        ctx.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--studio-accent').trim()||'#a99bff';
        const scale=Math.min(3,160/Math.max(1,textLines.length));
        textLines.slice(0,1200).forEach((line,index)=>{
          ctx.globalAlpha=index % 4===0?.8:.45;
          ctx.fillRect(3,index*scale,Math.min(49,line.trim().length*.85),Math.max(1,scale-1));
        });
      }
    }
    sync();
  }
  function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(paint);}
  function sync(){
    mirror.scrollTop=textarea.scrollTop;mirror.scrollLeft=textarea.scrollLeft;
    lines.scrollTop=textarea.scrollTop;
  }
  textarea.addEventListener('input',schedule);
  textarea.addEventListener('editor-diagnostics',schedule);
  textarea.addEventListener('scroll',sync);
  nav.addEventListener('click',event=>{
    const rect=minimap.getBoundingClientRect();
    const fraction=event.detail?bounded((event.clientY-rect.top)/rect.height,0,1,.5):.5;
    textarea.scrollTop=fraction*(textarea.scrollHeight-textarea.clientHeight);
  });
  nav.addEventListener('keydown',event=>{
    if(!['ArrowDown','ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    textarea.scrollTop+=(event.key==='ArrowDown'?1:-1)*120;
  });
  const resize=new ResizeObserver(()=>{if(shell.isConnected)schedule();else resize.disconnect();});
  resize.observe(textarea);
  const lifecycle=new MutationObserver(()=>{
    if(!shell.isConnected){
      resize.disconnect();lifecycle.disconnect();
      document.removeEventListener('studio-appearance',schedule);
    }
  });
  requestAnimationFrame(()=>{
    if(!shell.isConnected)return;
    document.addEventListener('studio-appearance',schedule);
    lifecycle.observe(document.body,{childList:true,subtree:true});
    paint();
  });
  return shell;
}
