import { mountCommandPalette } from '../components/navigation/CommandPalette.js';
import { mountStatusBar } from '../components/workspace/StatusBar.js';

export function mountAppShell({run}){
  const get=id=>document.getElementById(id);
  const palette=mountCommandPalette({run});
  const drawer=get('mobile-navigation');
  const sidebar=get('app-sidebar');
  const media=matchMedia('(max-width: 760px)');
  const shade=get('navigation-shade');
  const background=[get('studio-main'),get('workspace-dock'),document.querySelector('.studio-status'),document.querySelector('.studio-topbar-end')];
  let open=false;
  function paint(value,restore=false){
    open=value&&media.matches&&!sidebar.hidden;
    document.body.classList.toggle('studio-drawer-open',open);
    shade.hidden=!open;
    sidebar.inert=media.matches&&!open;
    for(const node of background)node.inert=open;
    drawer.setAttribute('aria-expanded',String(open));
    if(open)(sidebar.querySelector('[aria-current=page]')??sidebar.querySelector('.nav'))?.focus();
    if(restore)drawer.focus();
  }
  drawer.onclick=()=>paint(!open,open);
  shade.onclick=()=>paint(false,true);
  media.addEventListener('change',()=>paint(false));
  const observer=new MutationObserver(()=>{if(sidebar.hidden&&open)paint(false,true);});
  observer.observe(sidebar,{attributes:true,attributeFilter:['hidden']});
  get('global-search').onclick=()=>palette.open();
  document.addEventListener('keydown',event=>{
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){
      event.preventDefault();paint(false);palette.open();
    }else if(event.key==='Escape'&&open){event.preventDefault();paint(false,true);}
    else if(event.key==='Tab'&&open){
      const controls=[...sidebar.querySelectorAll('a[href],button:not(:disabled)')].filter(node=>node.getClientRects().length);
      controls.push(drawer);
      const index=controls.indexOf(document.activeElement);
      if(index===-1||event.shiftKey&&index===0||!event.shiftKey&&index===controls.length-1){
        event.preventDefault();
        (event.shiftKey?controls.at(-1):controls[0])?.focus();
      }
    }
  });
  sidebar.addEventListener('click',event=>{if(event.target.closest('.nav')&&open)paint(false,true);});
  paint(false);
  return {status:mountStatusBar(),route(){if(open)paint(false);}};
}
