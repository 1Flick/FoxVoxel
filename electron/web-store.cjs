'use strict';
// Only serve authenticated, sandboxed web resources. No filesystem extraction,
// process launch, preload or native component replacement.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {gunzipSync}=require('node:zlib');
const {parts,newer,authentic,webName,limit}=require('./updates.cjs');
const required=['index.html','src/main.js','src/ui.js','src/gestures.css'];
function eligible(name){
  return name==='index.html'||(/^src\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:js|mjs|css|json|png|ttf|txt)$/.test(name)&&
    !name.includes('..')&&!name.includes('/.')&&name!=='src/capes.json');
}
function inspect(file,version,sig,runtime,key){
  if(!parts(version)||sig.length!==384)throw Error('Invalid web receipt');
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.size>limit)throw Error('Invalid web package');
  const bytes=fs.readFileSync(file);
  const hash=crypto.createHash('sha256').update(bytes).digest('hex');
  if(!authentic({version,name:webName(version),size:bytes.length,hash},sig,key))throw Error('Invalid web signature');
  const data=JSON.parse(gunzipSync(bytes,{maxOutputLength:32*1024*1024}));
  if(data.format!==1||data.version!==version||data.runtime!==runtime)throw Error('Desktop upgrade required');
  const files=new Map();
  for(const [name,value] of Object.entries(data.files)){
    if(!eligible(name)||typeof value!=='string'||files.size>=1024)throw Error('Invalid web resource');
    files.set('/'+name,Buffer.from(value,'base64'));
  }
  for(const n of required)if(!files.get('/'+n)?.length)throw Error('Incomplete web package');
  return {version,files};
}
function atomic(file,state){
  const tmp=file+'.'+crypto.randomUUID()+'.tmp';
  try{
    fs.writeFileSync(tmp,JSON.stringify(state),{flag:'wx',flush:true});
    fs.renameSync(tmp,file);
  }finally{fs.rmSync(tmp,{force:true})}
}
function openStore({cache,base,runtime,key}){
  const statePath=path.join(cache,'web-state.json');
  let state={};
  try{
    const saved=JSON.parse(fs.readFileSync(statePath,'utf8'));
    if(saved.base===base&&saved.runtime===runtime)state=saved;
  }catch(e){if(e.code!=='ENOENT')console.warn('Using installed app:',e.message)}
  function save(next){
    fs.mkdirSync(cache,{recursive:true});
    atomic(statePath,{...next,base,runtime});
    state=next;
  }
  function load(receipt){
    if(!receipt||!newer(receipt.version,base))return null;
    const v=receipt.version;
    const dir=path.join(cache,v);
    if(fs.lstatSync(dir).isSymbolicLink())throw Error('Unexpected cache link');
    return inspect(path.join(dir,webName(v)),v,Buffer.from(receipt.signature,'base64'),runtime,key);
  }
  function reject(){
    const rejected=state.active?.version;
    save({active:state.previous,rejected});
  }
  // An unacknowledged first start (including a crash or power loss) is not retried.
  if(state.phase==='booting')reject();
  let selected=null;
  for(let i=0;i<2&&state.active;i++){
    try{selected=load(state.active);break}
    catch(e){console.warn('Rejected web release:',e.message);reject()}
  }
  if(selected&&state.phase==='queued')save({...state,phase:'booting'});
  const current=selected?.version||base;
  const receiptOf=p=>({version:p.item.version,signature:p.sig.toString('base64')});
  function validate(p){
    if(!newer(p.item.version,current)||p.item.version===state.rejected)throw Error('Rejected update');
    return load(receiptOf(p));
  }
  return {
    selected,current,cache,validate,
    get trial(){return state.phase==='booting'},
    get rejected(){return state.rejected},
    activate(p){
      if(state.phase==='booting'||state.phase==='queued')throw Error('Pending startup check');
      validate(p);
      save({active:receiptOf(p),previous:state.active,phase:'queued'});
    },
    healthy(){
      if(state.phase==='booting')save({...state,phase:'ready'});
    },
    fail(){
      if(state.phase!=='booting')return false;
      reject();
      return true;
    },
    clean(){
      const keep=[state.active?.version,state.previous?.version];
      if(!fs.existsSync(cache))return;
      for(const v of fs.readdirSync(cache)){
        if(!parts(v)||keep.includes(v)||newer(v,current))continue;
        const dir=path.join(cache,v);
        if(!fs.lstatSync(dir).isDirectory())continue;
        for(const suffix of ['','.part'])fs.rmSync(path.join(dir,webName(v)+suffix),{force:true});
        // Also retire the one-time migration download from the older updater.
        for(const ext of ['.exe','.exe.part'])fs.rmSync(path.join(dir,'FoxVoxel-Setup-'+v+'-x64'+ext),{force:true});
        try{fs.rmdirSync(dir)}catch{}
      }
    }
  };
}
module.exports={openStore,eligible,inspect};
