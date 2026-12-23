'use strict';
const {app,BrowserWindow,session,globalShortcut,dialog,ipcMain,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const {bindings}=require('../scripts/shortcuts.cjs');
// A side-by-side test bundle must never migrate or overwrite a live profile.
const preview=fs.existsSync(path.join(__dirname,'..','TEST-LOCAL'));
if(preview){
  const dir=path.join(app.getPath('appData'),'FoxVoxel-Tracking-Test');
  fs.mkdirSync(dir,{recursive:true});
  app.setPath('userData',dir);
  process.env.VTUBER_DATA=path.join(dir,'data');
  process.env.PORT='18417';
}
// Preserve existing installs, including IndexedDB recordings, without copying personal data into builds.
if (!process.env.VTUBER_DATA && !app.commandLine.hasSwitch('user-data-dir') &&
    !fs.existsSync(path.join(app.getPath('userData'), 'data'))) {
  const profiles = ['FlickVoxel', 'VTuber CPM'].map(n => path.join(app.getPath('appData'), n));
  const previous = profiles.find(p => fs.existsSync(path.join(p, 'data'))) ||
                   profiles.find(p => fs.existsSync(path.join(p, 'IndexedDB')));
  if (previous) app.setPath('userData', previous);
}
if(!app.requestSingleInstanceLock()){app.exit(0);return;}
app.setAppUserModelId('local.foxvoxel.studio');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
const data=process.env.VTUBER_DATA||path.join(app.getPath('userData'),'data');
// Seed only the first local run. Never copy a browser profile or include it in the build.
if(!process.env.VTUBER_DATA&&!fs.existsSync(data)){
  const old=path.resolve(path.dirname(process.execPath),'..','Minecraft-VTuber-CPM','data');
  if(fs.existsSync(path.join(old,'state.json'))){
    try{
      fs.mkdirSync(data,{recursive:true});
      for(const name of ['state.json','background.json','background.bin']){
        const from=path.join(old,name);
        if(fs.existsSync(from))fs.copyFileSync(from,path.join(data,name),fs.constants.COPYFILE_EXCL);
      }
    }catch(err){console.warn('Não foi possível importar o perfil anterior:',err.message);}
  }
}
process.env.VTUBER_DATA=data;
const {ready,PORT,events,toControl,setWeb}=require('../server.js');
const updates=!preview&&app.isPackaged&&process.platform==='win32'&&!!process.env.LOCALAPPDATA;
let store;
if(updates){
  const root=path.dirname(process.execPath);
  if(root.toLowerCase()===path.join(process.env.LOCALAPPDATA,'Programs','FoxVoxel').toLowerCase()&&
     fs.existsSync(path.join(root,'FoxVoxel.install'))){
    try{
      store=require('./web-store.cjs').openStore({
        cache:path.join(process.env.LOCALAPPDATA,'FoxVoxel','Updates'),
        base:app.getVersion(),runtime:require('../runtime-id.json')
      });
      setWeb(store.selected);
    }catch(err){console.warn('Using installed FoxVoxel:',err.message)}
  }
}
const origin='http://localhost:'+PORT;
const local=url=>{try{return new URL(url).origin===origin;}catch{return false;}};
let main,rows=[],paused=false,signature='';
const lastPress=new Map();
function register(){
  const wanted=paused?[]:rows;
  const next=JSON.stringify(wanted);
  if(signature===next)return;
  signature=next;
  globalShortcut.unregisterAll();
  lastPress.clear();
  const keys=[],gestures=[],failed=[];
  for(const {key,code,message} of wanted){
    let ok=false;
    try{
      ok=!!code&&globalShortcut.register(key,()=>{
        const now=Date.now(),last=lastPress.get(code)??0;
        lastPress.set(code,now);
        if(!paused&&now-last>550)toControl(message);
      });
    }catch{ /* unsupported accelerator */ }
    if(!ok){failed.push(key);continue;}
    keys.push(key.toLowerCase());
    if(message.type==='toggleGesture')gestures.push(message);
  }
  toControl({type:'registeredHotkeys',keys,gestures});
  if(failed.length)toControl({type:'hotkeysFailed',keys:failed});
}
events.on('state',state=>{rows=bindings(state.settings,state.cpm&&state.cpmHotkeys);register();});
events.on('hotkeys',flag=>{paused=flag;register();});
events.on('noControl',()=>{rows=[];paused=false;register();});
app.on('will-quit',()=>globalShortcut.unregisterAll());
app.on('second-instance',()=>{if(main&&!main.isDestroyed()){if(main.isMinimized())main.restore();main.show();main.focus();}});
app.on('window-all-closed',()=>app.quit());
const prefs={backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false};
app.on('web-contents-created',(_,contents)=>{
  contents.on('will-navigate',(e,url)=>{if(!local(url))e.preventDefault();});
  contents.setWindowOpenHandler(({url})=>local(url)?{action:'allow',overrideBrowserWindowOptions:{autoHideMenuBar:true,webPreferences:prefs}}:{action:'deny'});
});
Promise.all([app.whenReady(),ready]).then(async()=>{
  const s=session.defaultSession;
  s.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(d,cb)=>{
    cb({cancel:!local(d.url.replace(/^ws:/,'http:'))});
  });
  s.setPermissionRequestHandler((wc,perm,cb,details)=>cb(local(details.requestingUrl||wc.getURL())&&['media','clipboard-sanitized-write','fullscreen'].includes(perm)));
  const hidden=app.commandLine.hasSwitch('start-minimized');
  const desktopPrefs={...prefs,preload:path.join(__dirname,updates?'preload.cjs':'tracker-preload.cjs')};
  main=new BrowserWindow({width:1450,height:890,show:!hidden,title:preview?'FoxVoxel · Teste de tracking':'FoxVoxel',icon:path.join(__dirname,'../src/FoxVoxel.ico'),backgroundColor:'#1e2433',webPreferences:desktopPrefs});
  require('./nvidia-download.cjs').attach({main,ipcMain,origin,app,dialog,shell});
  require('./tracker-host.cjs').attach({main,app,ipcMain,origin,
    root:path.join(process.resourcesPath,'fox-engines')});
  if(updates)require('./update-service.cjs')({app,ipcMain,main,origin,store});
  main.setMenuBarVisibility(false);
  main.removeMenu();
  main.on('closed',()=>app.quit());
  main.on('page-title-updated',e=>e.preventDefault());
  await main.loadURL(origin+'/');
}).catch(err=>{
  dialog.showErrorBox('FoxVoxel',err.code==='EADDRINUSE'?'A porta '+PORT+' já está ocupada. Feche o servidor do start.bat ou o outro Studio e abra o FoxVoxel novamente.':err.message);
  app.quit();
});
