'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const crypto=require('node:crypto'),zlib=require('node:zlib'),os=require('node:os');
const {openStore}=require('../electron/web-store.cjs');
const {webName,stage}=require('../electron/updates.cjs');
const {privateKey,publicKey:key}=crypto.generateKeyPairSync('rsa',{modulusLength:3072});
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'fox-web-'));
const base='1.2.1-fox.8',v9='1.2.1-fox.9',v10='1.2.1-fox.10';
const cache=path.join(temp,'Updates');
const open=()=>openStore({cache,base,runtime:'fixture',key});
async function fixture(version,runtime='fixture',extra={}){
  const files=Object.fromEntries(['index.html','src/main.js','src/ui.js','src/gestures.css'].map(n=>[n,Buffer.from(version).toString('base64')]));
  Object.assign(files,extra);
  const bytes=zlib.gzipSync(JSON.stringify({version,files,runtime,format:1}));
  const name=webName(version),size=bytes.length;
  const hash=crypto.createHash('sha256').update(bytes).digest('hex');
  const sig=crypto.sign('sha256',Buffer.from(['FoxVoxel/web/v1',version,name,size,hash].join('|')),privateKey);
  const url='https://github.com/1Flick/FoxVoxel/releases/download/v'+version+'/'+name;
  const assets=[{name,size,state:'uploaded',digest:'sha256:'+hash,browser_download_url:url},
    {name:name+'.sig',size:sig.length,state:'uploaded',browser_download_url:url+'.sig'}];
  const get=async u=>u===url?new Response(bytes):u===url+'.sig'?new Response(sig):
    Response.json({tag_name:'v'+version,draft:false,prerelease:false,assets});
  return stage({current:base,signal:new AbortController().signal,cache,publicKey:key,get});
}
(async()=>{
  const profile=path.join(temp,'profile.json');
  fs.writeFileSync(profile,'untouched');
  const original=open(),ready=await fixture(v9);
  assert.equal(original.current,base);
  assert.throws(()=>original.activate({...ready,sig:Buffer.alloc(384)}),/signature/);
  original.validate(ready);
  assert.equal(open().current,base);
  original.activate(ready);
  const trial=open();
  assert(trial.trial);
  assert.equal(trial.selected.files.get('/index.html').toString(),v9);
  trial.healthy();
  assert.equal(open().current,v9);
  assert.throws(()=>open().activate(ready),/Rejected/);
  const awaitedBad=await fixture(v10,'other');
  assert.throws(()=>open().activate(awaitedBad),/Desktop upgrade/);
  const illegal=await fixture(v10,'fixture',{'../native.exe':'AA=='});
  assert.throws(()=>open().activate(illegal),/Invalid web resource/);
  const next=await fixture(v10);
  fs.appendFileSync(next.file,'bad');
  assert.throws(()=>open().activate(next),/signature/);
  open().activate(await fixture(v10));
  assert.equal(open().current,v10);
  // No health signal: simulated power loss before the first successful start.
  const recovered=open();
  assert.equal(recovered.current,v9);assert.equal(recovered.rejected,v10);
  assert.throws(()=>recovered.activate(next),/Rejected/);
  recovered.activate(await fixture('1.2.1-fox.11'));
  assert(open().fail());
  assert.equal(open().current,v9);
  fs.appendFileSync(ready.file,'corrupted');
  assert.equal(open().current,base);
  assert.equal(fs.readFileSync(profile,'utf8'),'untouched');
  console.log('ok: signed web package, exit switch, profile preserved, desktop mismatch, bad path, tamper, crash, interrupted start, recovery');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  if(path.dirname(temp)===path.resolve(os.tmpdir())&&path.basename(temp).startsWith('fox-web-'))fs.rmSync(temp,{recursive:true,force:true});
});
