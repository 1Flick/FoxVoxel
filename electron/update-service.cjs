'use strict';
const fs=require('node:fs'),path=require('node:path');
const {stage}=require('./updates.cjs');

// The renderer cannot provide a URL, executable, path or signing key.
module.exports=function attach({app,ipcMain,main,origin,store}){
  const current=store?.current||app.getVersion();
  const cache=store?.cache;
  const pref=path.join(app.getPath('userData'),'auto-update.json');
  const installed=!!store;
  let enabled=true;
  try{enabled=JSON.parse(fs.readFileSync(pref,'utf8')).enabled===true}catch(e){if(e.code!=='ENOENT')enabled=false}
  let pending=null,active=null,quitting=false,lastCheck=0;
  let state={enabled,installed,current,status:!installed?'portable':store.rejected?'rollback':enabled?'idle':'off'};
  function show(status,detail=''){
    if(state.status===status&&state.detail===detail&&state.enabled===enabled)return;
    state={enabled,installed,current,status,detail};
    if(!main.isDestroyed())main.webContents.send('fox:update-state',state);
  }
  async function check(){
    if(!enabled||!installed||store.trial||active||pending||quitting||Date.now()-lastCheck<30000)return;
    lastCheck=Date.now();
    const ticket=active=new AbortController();
    show('checking');
    try{
      const result=await stage({current,cache,signal:ticket.signal,report:n=>{if(ticket===active)show('loading',n)}});
      if(ticket!==active)return;
      pending=null;
      if(result){
        if(result.item.version===store.rejected){show('rollback');return}
        store.validate(result);
      }
      pending=result;
      show(result?'ready':'current',result?.item.version);
    }catch(e){
      if(ticket===active){
        if(e.message==='Desktop upgrade required'){show('desktop');return}
        console.warn('FoxVoxel update:',e.message);
        show(pending?'ready':'error',pending?.item.version);
      }
    }finally{if(ticket===active)active=null}
  }
  ipcMain.handle('fox:update',(event,action,value)=>{
    if(main.isDestroyed()||event.sender!==main.webContents||event.senderFrame!==main.webContents.mainFrame||
       new URL(event.senderFrame.url).origin!==origin)throw Error('Unknown sender');
    if(store?.trial&&action==='healthy'){
      store.healthy();
      clearTimeout(watchdog);
      if(enabled)void check();
    }
    if(installed&&action==='toggle'&&enabled===value)return state;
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
  let watchdog;
  if(installed){
    try{store.clean()}catch(e){console.warn('Update cleanup:',e.message)}
    if(store.trial){
      const recover=()=>{
        if(!quitting&&store.fail()){
          app.relaunch();
          app.quit();
        }
      };
      watchdog=setTimeout(recover,60000);
      main.webContents.once('render-process-gone',recover);
    }
    setTimeout(check,8000).unref();setInterval(check,6*3600*1000).unref();
  }
  app.on('will-quit',()=>{
    clearTimeout(watchdog);
    if(quitting)return;
    quitting=true;active?.abort();
    if(!pending||!enabled||!installed)return;
    try{store.activate(pending)}
    catch(err){console.warn('Update not activated:',err.message)}
  });
};
