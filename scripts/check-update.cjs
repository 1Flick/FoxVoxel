'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {newer,stage,launch,candidate}=require('../electron/updates.cjs');
async function run(){
  const cache=fs.mkdtempSync(path.join(os.tmpdir(),'fox-updates-'));
  try{
    const current='1.2.1-fox.5',version='1.2.1-fox.10',name='FoxVoxel-Setup-'+version+'-x64.exe',bytes=Buffer.from('test fixture, not executable');
    const {privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:3072});
    const hash=crypto.createHash('sha256').update(bytes).digest('hex');
    const signature=crypto.sign('sha256',Buffer.from(['FoxVoxel/windows-x64/v1',version,name,bytes.length,hash].join('|')),privateKey);
    const url='https://github.com/1Flick/FoxVoxel/releases/download/v'+version+'/'+name;
    const data={draft:false,prerelease:false,tag_name:'v'+version,assets:[
      {name,state:'uploaded',size:bytes.length,digest:'sha256:'+hash,browser_download_url:url},
      {name:name+'.sig',state:'uploaded',size:384,browser_download_url:url+'.sig'}]};
    assert(newer(version,current));
    for(const v of [current,'1.2.1-fox.4','1.2.1-fox.99-beta','../latest','1.2.1-fox.01'])assert(!newer(v,current));
    for(const prop of ['draft','prerelease'])assert.equal(candidate({...data,[prop]:true},current),null);
    assert.throws(()=>candidate({...data,assets:[]},current));
    assert.throws(()=>candidate({...data,assets:[{...data.assets[0],browser_download_url:'https://example.org'},data.assets[1]]},current));
    let asset=bytes,sig=signature,checks=0,called=0;
    const get=async u=>{
      if(u===url){checks++;return new Response(asset)}
      if(u===url+'.sig')return new Response(sig);
      assert.equal(u,'https://api.github.com/repos/1Flick/FoxVoxel/releases/latest');
      return Response.json(data);
    };
    const opts={cache,current,publicKey,get,signal:new AbortController().signal};
    assert.equal(await stage({...opts,get:async()=>null}),null);
    assert.equal(await stage({...opts,current:version}),null);
    sig=Buffer.alloc(384);await assert.rejects(stage(opts),/signature/);assert.equal(checks,0);
    sig=signature;asset=Buffer.alloc(bytes.length);await assert.rejects(stage(opts),/verification/);
    asset=bytes;const ready=await stage(opts);
    const cached=await stage(opts);assert.equal(checks,2);assert.equal(ready.file,cached.file);
    const open=async file=>{assert.equal(file,ready.file);called++;return ''};
    assert.equal(await launch(ready,current,open,publicKey),true);
    assert.equal(await launch(ready,version,open,publicKey),false);
    fs.writeFileSync(ready.file,Buffer.alloc(bytes.length));
    assert.equal(await launch(ready,current,open,publicKey),false);
    assert.equal(called,1);
    console.log('ok: stable versions, no releases, digest, signature, cache, rollback protection, tamper before launch');
  }finally{
    if(path.dirname(cache)===path.resolve(os.tmpdir())&&path.basename(cache).startsWith('fox-updates-'))fs.rmSync(cache,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
