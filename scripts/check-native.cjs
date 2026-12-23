'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {choose,offer,download}=require('../electron/nvidia-download.cjs');
const {workers}=require('../electron/tracker-host.cjs');
async function run(){
  const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'fox-rtx-'));
  const pool=workers(dir);
  try{
    for(const [model,arch] of [['2070','turing'],['3080','ampere'],['4070 SUPER','ada'],['5090','blackwell']]){
      const spec=choose(['AMD Radeon','NVIDIA GeForce RTX '+model]);
      assert(spec.file.endsWith('_'+arch+'.exe'));
      assert.equal(new URL(spec.url).origin,'https://international.download.nvidia.com');
    }
    assert.equal(choose(['NVIDIA GTX 1080','Intel']),null);
    assert.equal((await pool.open('nvidia')).error,'MISSING');
    assert((await pool.open('not-a-tracker')).error);
    assert((await pool.frame('invalid',new Uint8Array(4))).error);
    const cfg={pt:true,downloads:dir,signal:new AbortController().signal,progress:()=>{},
      detect:async()=>['NVIDIA GeForce RTX 4070 SUPER'],ask:async opts=>{
        assert.equal(opts.defaultId,1);assert(opts.detail.includes('1.33 GB'));return {response:1}
      }};
    let requests=0;
    const fake=async()=>{requests++;return new Response('TEST',{headers:{'Content-Length':'4'}})};
    cfg.get=async(spec,d,s,p)=>download({...spec,bytes:4},d,s,p,fake,async()=>true);
    assert.equal((await offer({...cfg,detect:async()=>['Intel']})).state,'unsupported');
    assert.equal((await offer(cfg)).state,'cancelled');
    assert.equal(requests,0);
    const ready=await offer({...cfg,ask:async()=>({response:0})});
    assert.equal(ready.state,'ready');assert.equal(requests,1);
    assert.equal(await fsp.readFile(ready.file,'utf8'),'TEST');
    if(process.platform==='win32')assert((await fsp.readFile(ready.file+':Zone.Identifier','utf8')).includes('ZoneId=3'));
    await fsp.unlink(ready.file);await fsp.rmdir(path.dirname(ready.file));
    const spec={file:'fixture.exe',bytes:4,url:'https://example.invalid/'};
    await assert.rejects(download(spec,dir,cfg.signal,cfg.progress,fake,async()=>false),/SIGNATURE/);
    await assert.rejects(download({...spec,bytes:5},dir,cfg.signal,cfg.progress,fake,async()=>true),/SIZE/);
    assert.deepEqual(await fsp.readdir(dir),[]);
    console.log('ok: RTX 20-50, no RTX, missing components, consent/cancel, mock download, Internet zone, size and signature rejection');
  }finally{pool.stop();await fsp.rmdir(dir)}
}
run().catch(e=>{console.error(e);process.exitCode=1});
