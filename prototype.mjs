import { randomUUID } from 'node:crypto';

function tracker(root, store, storageKey) {
  const form = root.querySelector('form');
  const input = form.elements.namedItem('item');
  const list = root.querySelector('ul');
  const counter = root.querySelector('output');
  let entries = [...list.children].map(item => ({text:item.querySelector('span').textContent,done:false}));
  try {
    const saved = JSON.parse(store?.getItem(storageKey) ?? 'null');
    if (Array.isArray(saved) && saved.every(item => typeof item?.text === 'string' && typeof item.done === 'boolean')) entries = saved;
  } catch {}
  const filters = [...root.querySelectorAll('[data-filter]')];
  const search=root.querySelector('[type=search]');
  search?.addEventListener('input',render);
  let filter = 'all';
  function render() {
    list.replaceChildren();
    counter.value = entries.filter(entry => entry.done).length + ' of ' + entries.length + ' complete';
    entries.forEach((entry,index) => {
      if(search&&!entry.text.toLowerCase().includes(search.value.trim().toLowerCase()))return;
      if ((filter === 'open' && entry.done) || (filter === 'done' && !entry.done)) return;
      const item = root.createElement('li');
      const toggle = root.createElement('button');
      toggle.type = 'button';
      toggle.textContent = entry.done ? '✓' : '○';
      toggle.setAttribute('aria-label',(entry.done ? 'Reopen ' : 'Complete ') + entry.text);
      toggle.addEventListener('click',() => { entry.done = !entry.done; save(); });
      const label = root.createElement('span');
      label.textContent = entry.text;
      if (entry.done) label.className = 'complete';
      const remove = root.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label','Remove '+entry.text);
      remove.addEventListener('click',() => { entries.splice(index,1); save(); });
      const edit=root.createElement('button');
      edit.type='button';edit.textContent='Edit';
      edit.addEventListener('click',()=>{
        const field=root.createElement('input');
        field.maxLength=120;field.value=entry.text;
        field.setAttribute('aria-label','Rename task');
        function finish(){
          if(field.value.trim()){entry.text=field.value.trim();save();}
          else field.focus();
        }
        field.addEventListener('keydown',event=>{
          if(event.key==='Enter')finish();
          if(event.key==='Escape')render();
        });
        label.replaceWith(field);
        const apply=root.createElement('button');
        apply.textContent='Save';apply.addEventListener('click',finish);
        edit.replaceWith(apply);field.focus();
      });
      item.append(toggle,label,edit,remove);
      list.append(item);
    });
  }
  function save() {
    try { store?.setItem(storageKey,JSON.stringify(entries)); } catch {}
    render();
  }
  filters.forEach(button => button.addEventListener('click',() => {
    filter=button.dataset.filter;
    filters.forEach(option => option.setAttribute('aria-pressed',String(option===button)));
    render();
  }));
  form.addEventListener('submit',event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    entries.push({text,done:false});
    input.value = '';
    save();
    input.focus();
  });
  render();
}

export function calculate(a, operator, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 'Enter two numbers.';
  const operations = {'+':()=>a+b,'−':()=>a-b,'×':()=>a*b,'÷':()=>b===0?NaN:a/b};
  const answer = operations[operator]?.();
  return formatNumber(answer);
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return 'Undefined result';
  if (Number.isInteger(value)) return String(value);
  // Remove short decimal rounding artifacts such as 0.30000000000000004.
  const rounded = Number(value.toPrecision(15));
  const original = String(value);
  const simplified = String(rounded);
  return simplified.length + 3 <= original.length &&
    Math.abs(value - rounded) <= Math.abs(value) * Number.EPSILON
    ? simplified : original;
}

const lengthUnits = {
  mm: {name:'Millimeters',meters:0.001},
  cm: {name:'Centimeters',meters:0.01},
  m: {name:'Meters',meters:1},
  km: {name:'Kilometers',meters:1000},
  in: {name:'Inches',meters:0.0254},
  ft: {name:'Feet',meters:0.3048},
  yd: {name:'Yards',meters:0.9144},
  mi: {name:'Miles',meters:1609.344}
};

function converter(root, units, format) {
  const form = root.querySelector('form');
  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields = form.elements;
    const value = fields.namedItem('amount').valueAsNumber;
    const from = units[fields.namedItem('from').value];
    const to = units[fields.namedItem('to').value];
    root.querySelector('output').value = format(value * (from.meters / to.meters));
  });
}

function weather(root){
  const button=root.querySelector('button');
  const output=root.querySelector('output');
  button.addEventListener('click',async()=>{
    if(window.top!==window.self||location.pathname.endsWith('/preview')){
      output.textContent='Open the exported app to fetch live weather. Studio previews are offline.';
      return;
    }
    button.disabled=true;
    output.textContent='Loading forecast…';
    try{
      const coords=root.querySelector('select').value.split(',');
      const url=new URL('https://api.open-meteo.com/v1/forecast');
      url.search=new URLSearchParams({latitude:coords[0],longitude:coords[1],current:'temperature_2m,wind_speed_10m'});
      const response=await fetch(url,{signal:AbortSignal.timeout(10000),credentials:'omit',referrerPolicy:'no-referrer'});
      if(!response.ok)throw Error();
      const {current}=await response.json();
      if(!Number.isFinite(current.temperature_2m)||!Number.isFinite(current.wind_speed_10m))throw Error();
      output.textContent=current.temperature_2m+' °C · Wind '+current.wind_speed_10m+' km/h';
    }catch{output.textContent='Weather unavailable. Check your connection and retry.';}
    finally{button.disabled=false;}
  });
}

function calculator(root, operation) {
  const form = root.querySelector('form');
  const log=root.querySelector('ol');
  form.addEventListener('submit',event => {
    event.preventDefault();
    const fields = form.elements;
    root.querySelector('output').value = operation(fields.first.valueAsNumber,fields.operator.value,fields.second.valueAsNumber);
    if(log){
      const line=root.createElement('li');
      line.textContent=fields.first.value+' '+fields.operator.value+' '+fields.second.value+' = '+root.querySelector('output').value;
      log.prepend(line);
      if(log.children.length>50)log.lastChild.remove();
    }
  });
}

const html = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const css = `
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#f4f3fa;color:#1c192a;font:16px/1.6 system-ui,sans-serif}
header,main{max-width:760px;margin:auto;padding:20px} header{border-bottom:1px solid #dedbe9;font-size:.85rem;font-weight:800;letter-spacing:.1em;text-transform:uppercase}
h1{font-size:clamp(2.4rem,8vw,4.6rem);line-height:1;letter-spacing:-.065em;margin:28px 0 15px;overflow-wrap:anywhere}p{color:#565164;margin:0 0 25px}
.workspace,section{background:white;border:1px solid #dedbe9;border-radius:16px;padding:20px;margin-top:20px}
form{display:flex;align-items:end;gap:8px;flex-wrap:wrap}form label{display:grid;gap:4px;flex:1;min-width:110px}input,select,button{font:inherit;border:1px solid #c9c4d9;border-radius:8px;padding:8px 10px;min-width:0;background:white;color:#1c192a}
form button,.button{background:var(--accent);border:1px solid var(--accent);color:white;font-weight:650}button{cursor:pointer}button[aria-pressed=true]{color:var(--accent);border-color:var(--accent)}a{color:var(--accent)}
.button{display:inline-block;text-decoration:none;padding:8px 15px;border-radius:8px}output{display:block;color:#554c67;margin:18px 0 9px}ul{padding:0;list-style:none}li{display:flex;gap:9px;align-items:center;margin-top:6px;border-bottom:1px solid #eceaf2;padding:6px 0}li span{flex:1;overflow-wrap:anywhere}.complete{text-decoration:line-through;color:#60586e}.filters{display:flex;gap:6px;flex-wrap:wrap}*{scroll-margin-top:12px}
`;

export function updateTrackerStorage(files, projectId) {
  const legacyScript = files?.['app.js'];
  if (!legacyScript?.includes("store?.getItem('studio-items')")) return files;
  const key = JSON.stringify('studio-items:' + projectId);
  return {...files, 'app.js':legacyScript
    .replace("store?.getItem('studio-items')", () => 'store?.getItem('+key+')')
    .replace("store?.setItem('studio-items',", () => 'store?.setItem('+key+',')};
}

export function buildPrototype(spec, color, projectId = randomUUID()) {
  const name=html(spec.title);
  const label=html(spec.label);
  const sections=(spec.sections.length?spec.sections:['Overview','Features','Get started']).map((item,i)=>'<section id="section-'+i+'"><h2>'+html(item)+'</h2>'+ (spec.items[i]?'<p>'+html(spec.items[i])+'</p>':'')+'</section>').join('');
  const options = selected => Object.entries(lengthUnits).map(([id,unit]) =>
    '<option value="'+id+'"'+(id===selected?' selected':'')+'>'+unit.name+'</option>'
  ).join('');
  const body={
    weather:'<div class="workspace"><label>City<select><option value="48.15,17.11">Bratislava</option><option value="51.51,-0.13">London</option><option value="40.71,-74.01">New York</option></select></label><button>Get weather</button><output aria-live="polite"></output><a href="https://open-meteo.com/">Weather data by Open-Meteo</a></div>',
    landing:'<a class="button" href="#section-0">Explore '+name+'</a>'+sections,
    tracker:'<div class="workspace"><form><label>'+label+' name<input name="item" required maxlength="120" placeholder="Add '+label.toLowerCase()+'"></label><button>Add '+label.toLowerCase()+'</button></form><output aria-live="polite"></output><label>Search tasks<input type="search"></label><div class="filters"><button data-filter="all" aria-pressed="true">All</button><button data-filter="open" aria-pressed="false">Open</button><button data-filter="done" aria-pressed="false">Complete</button></div><ul>'+spec.items.map(item=>'<li><span>'+html(item)+'</span></li>').join('')+'</ul></div>',
    converter:'<div class="workspace"><form><label>Amount<input required type="number" step="any" name="amount"></label><label>From<select name="from">'+options('m')+'</select></label><label>To<select name="to">'+options('ft')+'</select></label><button>Convert</button></form><output aria-live="polite">Enter an amount to begin.</output></div>',
    calculator:'<div class="workspace"><form><label>First value<input required type="number" step="any" name="first"></label><label>Operation<select name="operator"><option>+</option><option>−</option><option>×</option><option>÷</option></select></label><label>Second value<input required type="number" step="any" name="second"></label><button>Calculate</button></form><output aria-live="polite">Enter two values to begin.</output><h2>Calculation history</h2><ol></ol></div>'
  }[spec.kind];
  const scripts = {
    weather: weather+'\nweather(document);',
    tracker: tracker + '\nlet store; try { store=localStorage; } catch {} tracker(document,store,'+JSON.stringify('studio-items:'+projectId)+');',
    calculator: formatNumber + '\n' + calculate + '\n' + calculator + '\ncalculator(document,calculate);',
    converter: formatNumber + '\n' + converter + '\nconverter(document,'+JSON.stringify(lengthUnits)+',formatNumber);'
  };
  const logic = scripts[spec.kind];
  const network=spec.kind==='weather'?'connect-src https://api.open-meteo.com; ':'';
  return {'index.html':'<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\'; script-src \'self\'; '+network+'base-uri \'none\'; form-action \'none\'"><title>'+name+'</title><link rel="stylesheet" href="style.css"></head><body><header>'+name+'</header><main><h1>'+name+'</h1><p>'+html(spec.summary)+'</p>'+body+'</main>'+(logic?'<script defer src="app.js"></script>':'')+'</body></html>','style.css':':root{--accent:'+color+'}\n'+css,...(logic?{'app.js':logic}:{})};
}

export function renderPreview(files) {
  const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  const source=files['index.html'];
  return source.replace(/<meta http-equiv="Content-Security-Policy"[^>]+>/,'<meta http-equiv="Content-Security-Policy" content="'+policy+'">')
    .replace('<link rel="stylesheet" href="style.css">',()=>'<style>'+files['style.css']+'</style>')
    .replace('<script defer src="app.js"></script>',()=>'<script>'+files['app.js']+'</script>');
}
