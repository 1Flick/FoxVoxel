'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const SIZE=640*480*4;
function workers(root){
  const slots=new Map();
  function close(id){
    const w=slots.get(id);
    if(!w)return;
    slots.delete(id);
    w.done?.({error:'CLOSED'});
    w.proc.stdin.end();
    const timer=setTimeout(()=>{if(w.proc.exitCode===null)w.proc.kill()},1200);
    timer.unref();
    w.proc.once('exit',()=>clearTimeout(timer));
  }
  function receive(w,deadline){
    return new Promise(resolve=>{
      const timeout=setTimeout(()=>{w.done?.({error:'TIMEOUT'});close(w.id)},deadline);
      w.done=result=>{clearTimeout(timeout);w.done=null;resolve(result)};
    });
  }
  async function open(mode){
    if(mode!=='osf'&&mode!=='nvidia'||slots.size>=2)return {error:'BUSY'};
    const exe=path.join(root,'python','python.exe');
    if(process.platform!=='win32'||!fs.existsSync(exe))return {error:'MISSING'};
    const id=randomUUID();
    const proc=spawn(exe,['-I','-B','-u',path.join(root,'worker.py'),mode],
      {cwd:root,windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']});
    const w={id,proc};slots.set(id,w);
    const fail=()=>close(id);
    proc.once('error',fail);proc.once('exit',fail);
    proc.stdin.on('error',fail);proc.stdout.on('error',fail);
    let buf='';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data',data=>{
      buf+=data;
      if(buf.length>65536)return fail();
      let idx;
      while((idx=buf.indexOf('\n'))!==-1){
        const line=buf.slice(0,idx);buf=buf.slice(idx+1);
        if(!line.startsWith('FOX:'))continue;
        try{w.done?.(JSON.parse(line.slice(4)))}catch{fail()}
      }
    });
    const result=await receive(w,25000);
    if(result.ready!==mode){close(id);return {error:result.error||'INIT'}}
    return {id};
  }
  async function frame(id,data){
    const w=slots.get(id);
    if(!w||w.done||!(data instanceof Uint8Array)||data.byteLength!==SIZE)return {error:'FRAME'};
    const result=receive(w,5000);
    w.proc.stdin.write(data,err=>{if(err)close(id)});
    return result;
  }
  return {open,frame,close,stop:()=>{for(const id of slots.keys())close(id)}};
}
function attach({main,app,ipcMain,origin,root}){
  const engines=workers(root);
  ipcMain.handle('fox:tracker',async(e,op,key,bytes)=>{
    if(main.isDestroyed()||e.sender!==main.webContents||!e.senderFrame||e.senderFrame!==main.webContents.mainFrame||
        e.senderFrame.url!==origin+'/')return {error:'SENDER'};
    if(op==='open')return engines.open(key);
    if(op==='frame')return engines.frame(key,bytes);
    if(op==='close')engines.close(key);
    return {};
  });
  main.webContents.on('did-start-navigation',(_,url,inPlace,top)=>{if(top&&!inPlace)engines.stop()});
  main.webContents.on('render-process-gone',engines.stop);
  main.on('closed',engines.stop);
  app.on('will-quit',engines.stop);
}
module.exports={workers,attach};
