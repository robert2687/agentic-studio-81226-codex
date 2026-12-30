import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import { createStore, recordsEndpoint } from './data.mjs';

const types = ['text','multiline','number','date','select'];
const idPattern = /^[a-z][a-z0-9-]{0,31}$/;
const clean = (value,limit) => typeof value==='string'?value.trim().slice(0,limit):'';
const escaped = value => String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);

export function fullStackSchema(value) {
  function collectionList(entries, limit, normalize, name) {
    if (!Array.isArray(entries) || !entries.length || entries.length>limit) throw Error('Provide between 1 and '+limit+' '+name+'.');
    const result=entries.map(normalize);
    if (new Set(result.map(entry=>entry.id)).size!==result.length) throw Error('Each '+name+' ID must be unique.');
    return result;
  }
  function identity(entry) {
    const label=clean(entry?.label,60);
    if (typeof entry?.id!=='string' || !idPattern.test(entry.id) || !label) throw Error('Every collection and field needs a valid ID and a label.');
    return {id:entry.id,label};
  }
  const title=clean(value?.title,72);
  if (!title) throw Error('Provide an application title.');
  const resources=collectionList(value.resources,6,resource=>({
    ...identity(resource),
    fields:collectionList(resource.fields,9,field=>{
      const normalized=identity(field);
      if (!types.includes(field.type)) throw Error('Unsupported field type.');
      const options=field.type==='select' && Array.isArray(field.options)
        ? [...new Set(field.options.map(option=>clean(option,60)).filter(Boolean))].slice(0,12)
        : [];
      if (field.type==='select' && !options.length) throw Error('Select fields need at least one option.');
      return {...normalized,type:field.type,required:field.required===true,...(options.length?{options}:{})};
    },'fields')
  }),'collections');
  return {title,summary:clean(value.summary,250),resources};
}

const field=(id,label,type='text',extra={})=>({id,label,type,...extra});
const collection=(id,label,...fields)=>({id,label,fields});
const name=(label='Name')=>field('name',label,'text',{required:true});
const notes=field('notes','Notes','multiline');
const state=(...options)=>field('status','Status','select',{options});
const categories=[
  [/inventory|warehouse|stock levels|sku|products/i,[
    collection('products','Products',name('Product name'),field('sku','SKU'),field('quantity','Quantity','number',{required:true}),field('price','Unit price','number'),field('supplier','Supplier'),notes)
  ]],
  [/crm|clients?|customers?|sales leads/i,[
    collection('contacts','Contacts',name('Contact name'),field('email','Email'),field('company','Company'),state('New','Contacted','Active','Archived'),notes),
    collection('leads','Leads',name('Lead name'),field('email','Email'),state('New','Qualified','Won','Lost'),notes),
    collection('companies','Companies',name('Company name'),field('industry','Industry'),field('website','Website'),notes)
  ]],
  [/appointments?|booking|reservations?|calendar/i,[
    collection('bookings','Bookings',name('Booking name'),field('customer','Customer'),field('date','Date','date',{required:true}),field('time','Time'),state('Pending','Confirmed','Complete','Cancelled'),notes)
  ]],
  [/\bbooks?\b|librar(y|ies)/i,[
    collection('books','Books',name('Book title'),field('author','Author'),field('isbn','ISBN'),state('Available','Checked out','Archived'),notes)
  ]],
  [/expenses?|budgets?|finance/i,[
    collection('expenses','Expenses',name('Description'),field('date','Date','date',{required:true}),field('amount','Amount','number',{required:true}),field('category','Category'),state('Pending','Approved','Paid'),notes)
  ]],
  [/invoices?|billing/i,[
    collection('invoices','Invoices',name('Invoice number'),field('client','Client'),field('amount','Amount','number',{required:true}),field('due','Due date','date'),state('Draft','Sent','Paid','Overdue'),notes)
  ]],
  [/orders?|e-commerce|ecommerce/i,[
    collection('orders','Orders',name('Order number'),field('customer','Customer'),field('total','Order total','number'),state('Received','Processing','Shipped','Delivered','Cancelled'),notes)
  ]],
  [/tasks?|project|issues?|tickets?|todo/i,[
    collection('tasks','Tasks',name('Task title'),field('owner','Owner'),field('due','Due date','date'),state('To do','In progress','Done'),notes)
  ]]
];

export function localFullStackPlan(base,brief) {
  const slug=text=>text.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const custom=brief.split(/\r?\n/).filter(line=>/^\s*collection\s+/i.test(line)).map(line=>{
    const parts=/^\s*collection\s+([^:]+):(.+)$/i.exec(line);
    if(!parts)throw Error('Use Collection Vehicles: Model*, Mileage number, Status [Ready|Busy]');
    return collection(slug(parts[1]),parts[1],...parts[2].split(',').map(token=>{
      const required=token.trim().endsWith('*');
      const raw=token.trim().replace(/\*$/,'').trim();
      const options=/\[([^\]]+)\]$/.exec(raw);
      const type=options?'select':/\s+(number|date|text|multiline)$/i.exec(raw)?.[1]?.toLowerCase()??'text';
      const label=raw.replace(/\[.*\]$|\s+(number|date|text|multiline)$/i,'').trim();
      return field(slug(label),label,type,{required,options:options?.[1].split('|')});
    }));
  });
  // Plain-language briefs can describe their own data model without schema syntax.
  const described=/\b(?:track|manage|record|log)\s+([a-z][a-z -]{1,35}?)\s+with\s+([^.!?\n]+)/i.exec(brief);
  if(!custom.length&&described&&described[2].includes(',')){
    const labels=described[2].split(/,\s*(?:and\s+)?|\s+and\s+/i).map(x=>x.trim()).filter(Boolean);
    const fields=labels.map((label,i)=>{
      const type=/\b(date|deadline|due|birthday)\b/i.test(label)?'date':
        /\b(price|cost|mileage|amount|quantity|count|hours|weight|rating|total|age)\b/i.test(label)?'number':
        /\b(notes|description|comments)\b/i.test(label)?'multiline':'text';
      return slug(label)==='status'?state('New','In progress','Done'):field(slug(label),label,type,{required:i===0});
    });
    custom.push(collection(slug(described[1]),described[1],...fields));
  }
  const inferred=categories.filter(([pattern])=>pattern.test(brief)).flatMap(([,items])=>items);
  const resources=custom.length?custom:inferred;
  return fullStackSchema({
    title:base.title,summary:base.summary,
    resources:resources.length?resources:[collection('records','Records',name(),field('category','Category'),state('Open','In progress','Complete'),notes)]
  });
}

function page(schema) {
  const config=JSON.stringify(schema).replaceAll('<','\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(schema.title)}</title><link rel="stylesheet" href="style.css"><script defer src="app.js"></script></head>
<body><header><div class="brand">${escaped(schema.title)}</div><nav id="collections" aria-label="Collections"></nav></header>
<main><div class="intro"><h1 id="collection-title"></h1><p>${escaped(schema.summary)}</p></div>
<p class="preview-note" hidden>Preview records reset when this preview closes. Run the exported app to store records in SQLite.</p>
<div id="metrics"></div><div class="workspace"><section class="panel records-panel" aria-label="Records"><div class="toolbar">
<label>Search records<input id="record-search" type="search" placeholder="Search any field"></label><div id="status-chart"></div><p id="record-count" aria-live="polite"></p></div>
<div class="form-actions"><select aria-label="Filter by choice" id="choice"></select><button id="layout" class="secondary">Board</button><button id="export" class="secondary">Export JSON</button></div>
<div id="board"></div><p class="empty" id="empty-records"></p><div class="table-wrap"><table id="records" hidden><thead id="record-head"></thead><tbody id="record-body"></tbody></table></div></section>
<section class="panel editor"><h2 id="form-title">New record</h2><form id="record-form"><div id="record-fields"></div>
<div class="form-actions"><button class="primary" id="save-record" type="submit">Add record</button><button type="button" class="secondary" id="cancel-edit" hidden>Cancel</button></div></form></section></div>
<p id="status" role="status"></p></main>
<dialog id="delete-dialog"><h2>Delete this record?</h2><div class="form-actions"><button type="button" id="deny-delete" class="secondary">Keep record</button><button type="button" id="confirm-delete" class="danger">Delete record</button></div></dialog>
<script type="application/json" id="schema">${config}</script>
</body></html>`;
}

function instructions(schema) {
  const collectionNames=schema.resources.map(resource=>resource.label).join(', ');
  return `# ${schema.title}

${schema.summary}

## Start the app

Install Node.js 22.15 or later. Open a terminal in the extracted folder and run:

\`\`\`sh
npm start
\`\`\`

Open http://127.0.0.1:3000. Your records are stored in \`app.sqlite\` beside the server. Back up that file to keep your data. Set \`PORT\` or \`APP_DATABASE\` to change the port or database path.

Collections: ${collectionNames}.

The browser interface supports adding, editing, searching, filtering, exporting and deleting records. Choice fields enable board view. Totals reflect matching records. Run npm test to verify each collection against an in-memory database. The same operations are available through the JSON API at \`/api/records/{collection}\`. Use the IDs in \`schema.json\`. Send record fields as a JSON object in POST and PUT requests.

Set APP_PASSWORD before startup to require HTTP Basic login as studio. Keep the password outside the project. This is a single-user workspace that listens on the loopback interface. A shared deployment requires authentication, authorization, HTTPS, and a deployment-specific review.
`;
}

export async function buildFullStack(schema) {
  const assets = ['client.js','style.css'];
  const [script,styles]=await Promise.all(assets.map(name=>readFile(new URL(name,import.meta.url),'utf8')));
  return {
    'index.html':page(schema),
    'style.css':styles,
    'app.js':script,
    ...await buildBackend(schema),
    'README.md':instructions(schema)
  };
}

export async function buildBackend(schema) {
  const [server,data]=await Promise.all(['server.mjs','data.mjs'].map(name=>readFile(new URL(name,import.meta.url),'utf8')));
  return {
    'server.mjs':server,
    'data.mjs':data,
    'schema.json':JSON.stringify(schema,null,2)+'\n',
    'package.json':JSON.stringify({name:'studio-generated-app',version:'1.0.0',private:true,type:'module',engines:{node:'>=22.15.0'},scripts:{start:'node server.mjs',test:'node --test records.test.mjs'}},null,2)+'\n',
    '.gitignore':'*.sqlite*\nnode_modules/\n.env\n',
    'records.test.mjs':await readFile(new URL('checks.txt',import.meta.url),'utf8')
  };
}

export function previewFullStack(files) {
  return files['index.html']
    .replace('<body>','<body data-preview>')
    .replace('<p class="preview-note" hidden>','<p class="preview-note">')
    .replace('<link rel="stylesheet" href="style.css">',()=>'<style>'+files['style.css']+'</style>')
    .replace('<script defer src="app.js"></script>','')
    .replace('</body>',()=>'<script>'+files['app.js']+'</script></body>');
}

export function checkFullStackSource(files) {
  if (!files['server.mjs'] || !files['schema.json'] || !files['index.html']) throw Error('Project files are incomplete.');
  fullStackSchema(JSON.parse(files['schema.json']));
  new Script(files['app.js'],{filename:'app.js'});
}

export async function checkFullStackRecords(schema) {
  const store=createStore(schema,':memory:');
  try {
    for (const resource of schema.resources) {
      const fields=Object.fromEntries(resource.fields.map(field=>[
        field.id,({number:1,date:'2026-01-01',select:field.options?.[0]})[field.type] ?? 'Test record'
      ]));
      const endpoint=(method,id,values)=>recordsEndpoint({schema,store,method,path:'/api/records/'+resource.id+(id?'/'+id:''),readBody:async()=>values});
      const [created,record]=await endpoint('POST',null,fields);
      if (created!==201) throw Error('Record creation failed.');
      const [updated]=await endpoint('PUT',record.id,fields);
      const [listed,records]=await endpoint('GET');
      const [deleted]=await endpoint('DELETE',record.id);
      if (updated!==200 || listed!==200 || records[0]?.id!==record.id || deleted!==204) throw Error('The records API failed its CRUD check.');
    }
  } finally { store.close(); }
}
