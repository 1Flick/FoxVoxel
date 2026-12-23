'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path');
const {createHash,verify}=require('node:crypto');
const {Readable,Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const api='https://api.github.com/repos/1Flick/FoxVoxel/releases/latest';
const download='https://github.com/1Flick/FoxVoxel/releases/download/';
const hosts=new Set(['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com']);
const key=fs.readFileSync(path.join(__dirname,'update-key.pem'),'utf8');

function parts(s){
  const m=typeof s==='string'&&/^(\d{1,5})\.(\d{1,5})\.(\d{1,5})-fox\.(\d{1,5})$/.exec(s);
  if(!m||m[0]!==s)return null;
  const a=m.slice(1).map(Number);
  return a.every((v,i)=>v<=65535&&String(v)===m[i+1])?a:null;
}
function newer(next,current){
  const a=parts(next),b=parts(current);
  if(!a||!b)return false;
  for(let i=0;i<4;i++)if(a[i]!==b[i])return a[i]>b[i];
  return false;
}
function candidate(release,current){
  if(!release||release.draft!==false||release.prerelease!==false||!release.tag_name?.startsWith('v'))return null;
  const v=release.tag_name.slice(1);
  if(!newer(v,current))return null;
  const name='FoxVoxel-Setup-'+v+'-x64.exe',url=download+'v'+v+'/'+name;
  function asset(filename){
    const matches=release.assets.filter(a=>a.name===filename&&a.state==='uploaded');
    if(matches.length!==1)throw Error('Missing update asset');
    return matches[0];
  }
  const exe=asset(name),sig=asset(name+'.sig');
  if(exe.browser_download_url!==url||sig.browser_download_url!==url+'.sig'||sig.size!==384||
    !Number.isSafeInteger(exe.size)||exe.size<1||exe.size>512*1024*1024||!/^sha256:[a-f0-9]{64}$/.test(exe.digest))throw Error('Invalid release metadata');
  return {version:v,name,size:exe.size,hash:exe.digest.slice(7),url};
}
function authentic(item,signature,publicKey=key){
  const message=['FoxVoxel/windows-x64/v1',item.version,item.name,item.size,item.hash].join('|');
  return verify('sha256',Buffer.from(message),publicKey,signature);
}
async function request(url,signal){
  for(let n=0;n<5;n++){
    const u=new URL(url);
    if(u.protocol!=='https:'||!hosts.has(u.host)||u.username||u.password)throw Error('Unexpected update host');
    const res=await fetch(u,{signal,redirect:'manual',headers:{'User-Agent':'FoxVoxel-Windows-Updater'}});
    if(res.status===404&&url===api)return null;
    if(res.status===200)return res;
    await res.body?.cancel();
    const next=res.headers.get('location');
    if(!next||![301,302,303,307,308].includes(res.status))throw Error('Update server: '+res.status);
    url=new URL(next,u).href;
  }
  throw Error('Too many redirects');
}
async function small(url,max,signal,get){
  const res=await get(url,AbortSignal.any([signal,AbortSignal.timeout(20000)]));
  if(!res)return null;
  let size=0;const chunks=[];
  for await(const chunk of res.body){
    if((size+=chunk.length)>max)throw Error('Response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function validFile(file,item){
  try{
    const stat=await fsp.lstat(file);
    if(!stat.isFile()||stat.size!==item.size)return false;
    const hash=createHash('sha256');
    for await(const chunk of fs.createReadStream(file))hash.update(chunk);
    return hash.digest('hex')===item.hash;
  }catch{return false}
}
async function stage({current,cache,signal,get=request,publicKey=key,report=()=>{}}){
  const data=await small(api,1024*1024,signal,get);
  if(!data)return null;
  const item=candidate(JSON.parse(data),current);
  if(!item)return null;
  const sig=await small(item.url+'.sig',512,signal,get);
  if(!sig||!authentic(item,sig,publicKey))throw Error('Invalid update signature');
  const dir=path.join(cache,item.version);
  await fsp.mkdir(dir,{recursive:true});
  if((await fsp.lstat(dir)).isSymbolicLink())throw Error('Invalid cache path');
  const file=path.join(dir,item.name);
  if(!await validFile(file,item)){
    const tmp=file+'.part';
    await fsp.rm(tmp,{force:true});
    try{
      report(0);
      const combined=AbortSignal.any([signal,AbortSignal.timeout(15*60*1000)]);
      const res=await get(item.url,combined);
      let bytes=0;
      const limit=new Transform({transform(chunk,encoding,done){
        bytes+=chunk.length;
        if(bytes>item.size)return done(Error('Update exceeds signed size'));
        report(Math.floor(100*bytes/item.size));done(null,chunk);
      }});
      await pipeline(Readable.fromWeb(res.body),limit,fs.createWriteStream(tmp,{flags:'wx'}),{signal:combined});
      if(!await validFile(tmp,item))throw Error('Update verification failed');
      await fsp.rename(tmp,file);
    }finally{await fsp.rm(tmp,{force:true})}
  }
  signal.throwIfAborted();
  // Preserve the Windows Internet zone and normal SmartScreen checks.
  if(process.platform==='win32')await fsp.writeFile(file+':Zone.Identifier','[ZoneTransfer]\r\nZoneId=3\r\nHostUrl='+item.url+'\r\n');
  return {file,item,sig};
}
async function launch(pending,current,open,publicKey=key){
  if(!pending)return false;
  const {file,item,sig}=pending;
  if(!newer(item.version,current)||!authentic(item,sig,publicKey)||!await validFile(file,item))return false;
  const err=await open(file);
  if(err)throw Error('Unable to start the installer');
  return true;
}
module.exports={parts,newer,candidate,authentic,validFile,stage,launch};
