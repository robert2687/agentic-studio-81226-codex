export function preparePreview(input,target){
  const roots=[];
  for(const name of input.keys()){
    if(!/(^|\/)index\.html$/.test(name))continue;
    const root=name.slice(0,-10);
    const manifest=input.get(root+'package.json');
    if(!manifest)continue;
    let config;
    try{config=JSON.parse(manifest);}catch{continue;}
    if(config.dependencies?.vite||config.devDependencies?.vite)roots.push({root,config});
  }
  let app;
  if(target!==undefined){
    if(typeof target!=='string'||!/(^|\/)package\.json$/.test(target)||!input.has(target))
      throw Error('Select an existing project package.');
    const root=target.slice(0,-12);
    app=roots.find(item=>item.root===root);
    if(!app){
      const config=JSON.parse(input.get(target));
      if(typeof config.scripts?.build!=='string'||!config.scripts.build.trim())
        throw Error('No npm build script here. Select a web package or an HTML file.');
      app={root,config,custom:true};
    }
  }else app=roots.find(item=>!item.root)??(roots.length===1&&roots[0]);
  if(!app)throw Error('Choose a frontend package in Preview to build this repository.');
  const {root,config,custom=false}=app;
  const files=new Map();
  for(const [name,value] of input){
    if(!name.startsWith(root))continue;
    const path=name.slice(root.length);
    if(path.includes('\\')||path.split('/').some(part=>['','.','..'].includes(part)))throw Error('Invalid project path.');
    files.set(path,value);
  }
  const lock=files.get('package-lock.json');
  if(config.workspaces)throw Error('Preview requires a standalone Vite package.');
  let manifest=files.get('package.json');
  const logs=['App directory · '+(root||'.')];
  let html=files.get('index.html')?.toString()??'';
  if(files.has('index.tsx')&&!files.has('index.js')&&/<script\s+type=["']module["']\s+src=["'](?:\.\/|\/)?index\.tsx["']/i.test(html)){
    html=html.replace(/<script\s+type=["']module["']\s+src=["']\/index\.js["']\s*>\s*<\/script>/gi,()=>{
      logs.push('Skipped missing duplicate index.js entry.');return '';
    });
  }
  let tailwind=false;
  if(!lock){
    const dependencies=Object.create(null);
    for(const group of [config.devDependencies,config.dependencies,config.optionalDependencies]){
      for(const [name,version] of Object.entries(group??{})){
        if(!/^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)||typeof version!=='string'||!/^([a-z][\w.-]*|[~^<>=*0-9][\w ~^<>=*.+|-]*)$/i.test(version))
          throw Error('Preview dependencies must use npm registry versions.');
        dependencies[name]=version;
      }
    }
    // Marked 13 changed renderer callbacks from strings to token objects.
    if(dependencies.marked==='latest'&&Array.from(files).some(([path,data])=>
      /\.tsx?$/.test(path)&&/from ['"]marked['"]/.test(data.toString())&&
      /\.paragraph\s*=\s*\(\w+:\s*string\)/.test(data.toString()))){
      dependencies.marked='12.0.2';
      logs.push('Using Marked 12 for legacy string renderer callbacks.');
    }
    const cdn=/<script\s+src=["']https:\/\/cdn\.tailwindcss\.com\/?["']\s*>\s*<\/script>/i;
    if(cdn.test(html)&&!files.has('studio-preview.css')&&!dependencies.tailwindcss){
      tailwind=true;
      dependencies.tailwindcss='3.4.17';
      files.set('studio-preview.css','@tailwind base;@tailwind components;@tailwind utilities;');
      html=html.replace(cdn,'<link rel="stylesheet" href="./studio-preview.css">');
      logs.push('Compiled Tailwind locally for offline preview.');
    }
    manifest=JSON.stringify({private:true,dependencies});
    logs.push('Resolved npm versions temporarily without a lockfile.');
  }
  if(html)files.set('index.html',html);
  return {files,manifest,lock,logs,tailwind,custom};
}
