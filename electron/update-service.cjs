'use strict';
const fs=require('node:fs'),path=require('node:path');
const {parts,newer,stage,launch}=require('./updates.cjs');

// The renderer cannot provide a URL, executable, path or signing key.
module.exports=function attach({app,ipcMain,shell,main,origin}){
  const current=app.getVersion();
  const cache=path.join(process.env.LOCALAPPDATA,'FoxVoxel','Updates');
  const pref=path.join(app.getPath('userData'),'auto-update.json');
  const installed=path.dirname(process.execPath).toLowerCase()===path.join(process.env.LOCALAPPDATA,'Programs','FoxVoxel').toLowerCase()&&
    fs.existsSync(path.join(path.dirname(process.execPath),'FoxVoxel.install'));
  let enabled=true;
  try{enabled=JSON.parse(fs.readFileSync(pref,'utf8')).enabled===true}catch(e){if(e.code!=='ENOENT')enabled=false}
  let pending=null,active=null,quitting=false,lastCheck=0;
  let state={enabled,installed,current,status:!installed?'portable':enabled?'idle':'off'};
  function show(status,detail=''){
    if(state.status===status&&state.detail===detail&&state.enabled===enabled)return;
    state={enabled,installed,current,status,detail};
    if(!main.isDestroyed())main.webContents.send('fox:update-state',state);
  }
  async function check(){
    if(!enabled||!installed||active||quitting||Date.now()-lastCheck<30000)return;
    lastCheck=Date.now();
    const ticket=active=new AbortController();
    show('checking');
    try{
      const result=await stage({current,cache,signal:ticket.signal,report:n=>{if(ticket===active)show('loading',n)}});
      if(ticket!==active)return;
      pending=result;
      show(result?'ready':'current',result?.item.version);
    }catch(e){
      if(ticket===active){
        console.warn('FoxVoxel update:',e.message);
        show(pending?'ready':'error',pending?.item.version);
      }
    }finally{if(ticket===active)active=null}
  }
  ipcMain.handle('fox:update',(event,action,value)=>{
    if(main.isDestroyed()||event.sender!==main.webContents||event.senderFrame!==main.webContents.mainFrame||
       new URL(event.senderFrame.url).origin!==origin)throw Error('Unknown sender');
    if(installed&&action==='toggle'&&typeof value==='boolean'){
      fs.writeFileSync(pref,JSON.stringify({enabled:value}));
      enabled=value;
      if(!enabled){
        active?.abort();active=null;pending=null;show('off');
      }else{lastCheck=0;void check()}
    }
    if(action==='check')void check();
    return state;
  });
  if(installed){
    fs.promises.readdir(cache).then(names=>Promise.all(names.filter(v=>parts(v)&&!newer(v,current)).map(async v=>{
      const dir=path.join(cache,v);
      if((await fs.promises.lstat(dir)).isSymbolicLink())return;
      for(const ext of ['.exe','.exe.part'])await fs.promises.rm(path.join(dir,'FoxVoxel-Setup-'+v+'-x64'+ext),{force:true});
      await fs.promises.rmdir(dir).catch(()=>{});
    }))).catch(()=>{});
    setTimeout(check,8000).unref();setInterval(check,6*3600*1000).unref();
  }
  app.on('will-quit',event=>{
    if(quitting)return;
    quitting=true;active?.abort();
    if(!pending||!enabled||!installed)return;
    event.preventDefault();
    launch(pending,current,file=>shell.openPath(file)).catch(e=>console.warn(e.message)).finally(()=>app.quit());
  });
};
