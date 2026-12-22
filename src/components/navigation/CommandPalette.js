import { withLocalSession } from '../../app/AppProviders.js';
import { button, element } from '../ui/elements.js';
import { matchCommands } from './commands.js';

export function mountCommandPalette({run}){
  const dialog=element('dialog',undefined,'studio-palette');
  dialog.setAttribute('aria-label','Command palette');
  const search=element('input',undefined,'studio-search-input');
  search.type='search';search.placeholder='Search projects, files, repositories, agents or commands';
  search.setAttribute('aria-label','Search Studio');search.autocomplete='off';
  const results=element('div',undefined,'studio-search-results');
  const status=element('p',undefined,'studio-muted');status.setAttribute('role','status');
  const close=button('Close',()=>dialog.close());
  const header=element('div',undefined,'studio-palette-header');header.append(search,close);
  dialog.append(header,results,status);
  document.body.append(dialog);
  let entries=[],active=0,controller,timer,remote=[];
  function render(){
    entries=[...matchCommands(search.value).slice(0,search.value?7:10),...remote].slice(0,22);
    active=Math.min(active,Math.max(0,entries.length-1));
    results.replaceChildren(...entries.map(([label,route,kind],index)=>{
      const option=button('',()=>pick(route),'studio-search-result');
      option.append(element('strong',label),element('small',kind));
      option.setAttribute('aria-current',String(index===active));return option;
    }));
  }
  function pick(route){dialog.close();run(route);}
  function query(){
    clearTimeout(timer);controller?.abort();remote=[];active=0;
    const value=search.value.trim();
    render();status.textContent=value.length<2?'Enter two characters to search workspace data.':'Searching workspace…';
    if(value.length<2)return;
    const request=new AbortController();controller=request;
    timer=setTimeout(async()=>{
      try{
        const data=await withLocalSession('studio/search?'+new URLSearchParams({q:value}),{signal:request.signal});
        if(request.signal.aborted)return;
        remote=data.results.map(item=>[item.label,item.route,item.kind]);render();
        status.textContent=entries.length?'':'No results.';
      }catch(error){if(!request.signal.aborted)status.textContent=error.status===401?'Open Settings to unlock workspace search.':error.message;}
    },220);
  }
  search.oninput=query;
  search.onkeydown=event=>{
    if(event.key==='Enter'&&entries[active]){event.preventDefault();pick(entries[active][1]);}
    if(!['ArrowDown','ArrowUp'].includes(event.key)||!entries.length)return;
    event.preventDefault();
    active=(active+entries.length+(event.key==='ArrowDown'?1:-1))%entries.length;
    Array.from(results.children).forEach((item,index)=>item.setAttribute('aria-current',String(index===active)));
    results.children[active]?.scrollIntoView({block:'nearest'});
  };
  dialog.addEventListener('close',()=>{clearTimeout(timer);controller?.abort();});
  return {open(){
    if(dialog.open)return;
    dialog.showModal();search.value='';query();search.focus();
  }};
}
