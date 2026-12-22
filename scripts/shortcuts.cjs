// Native Windows equivalent of the desktop app's globalShortcut provider.
const {spawn,execFile}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const compiler=path.join(process.env.SystemRoot||'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe');
const available=process.platform==='win32'&&fs.existsSync(compiler);
function accelerator(key){
  if(typeof key!=='string'||key.length>48)return 0;
  const parts=key.toUpperCase().split('+'), code=parts.pop();
  let mods=0;
  for(const k of parts){
    const m={ALT:1,CTRL:2,SHIFT:4,SUPER:8}[k];
    if(!m)return 0;
    mods|=m;
  }
  const vk=/^[A-Z0-9]$/.test(code)?code.charCodeAt(0):/^F(?:[1-9]|1\d|2[0-4])$/.test(code)?111+Number(code.slice(1)):
    /^NUM\d$/.test(code)?96+Number(code.slice(3)):({';':186,'=':187,',':188,'-':189,'.':190,'/':191,'\x60':192,'[':219,'\\':220,']':221,"'":222})[code];
  return vk&&((mods&11)||(vk>=124&&vk<=135))?(mods<<8)|vk:0;
}
function bindings(s,gestures){
  const rows=[];
  function add(key,type,id){
    if(typeof key!=='string'||!/(?:^|\+)(?:Ctrl|Alt|Super)\+|(?:^|\+)F(?:1[3-9]|2[0-4])$/i.test(key)||rows.length>=128)return;
    rows.push({key,code:accelerator(key),message:{type,id}});
  }
  for(const [field,type] of [['poses','togglePose'],['emotes','playEmote'],['cameras','useCamera']])
    for(const [id,key] of Object.entries(s?.[field]?.keys||{}))add(key,type,id);
  add(s?.recording?.key,'toggleRecord');
  // Only the active CPM's clips are eligible. Never register inactive profiles.
  if(typeof gestures?.model==='string'&&gestures.model.startsWith('cpm:')){
    for(const [id,key] of Object.entries(gestures.keys||{})){
      if(rows.length>=128)break;
      const code=accelerator(key);
      if(!code||rows.some(row=>row.code===code))continue;
      rows.push({key,code,message:{type:'toggleGesture',id,model:gestures.model,key}});
    }
  }
  return rows;
}
function install(events,send){
  let worker,building=false,paused=false,want=[],last='',rev=0,active=new Map();
  function report(){
    const keys=Array.from(active.values(),r=>r.key.toLowerCase());
    const gestures=Array.from(active.values(),r=>r.message).filter(m=>m.type==='toggleGesture');
    send({type:'registeredHotkeys',keys,gestures});
    const failed=want.filter((r,i)=>!active.has(i+1)).map(r=>r.key);
    if(!paused&&failed.length)send({type:'hotkeysFailed',keys:failed});
  }
  function update(){
    const rows=paused?[]:want, signature=JSON.stringify(rows);
    if(last===signature)return;
    active.clear();
    if(!worker){
      if(!rows.length||building)return;
      building=true;
      const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mcvt-keys-')),exe=path.join(dir,'Shortcuts.exe');
      const cleanup=()=>{try{if(fs.existsSync(exe))fs.unlinkSync(exe);fs.rmdirSync(dir);}catch{}};
      execFile(compiler,['/nologo','/target:exe','/out:'+exe,path.join(__dirname,'Shortcuts.cs')],{windowsHide:true,timeout:20000},err=>{
        building=false;
        if(err||!want.length){cleanup();report();return;}
        worker=spawn(exe,[],{windowsHide:true,stdio:['pipe','pipe','ignore']});
        worker.stdin.on('error',()=>{});worker.on('error',()=>{});
        worker.once('close',()=>{worker=null;active.clear();last='';cleanup();report();});
        require('node:readline').createInterface({input:worker.stdout}).on('line',line=>{
          const [action,n,...ids]=line.trim().split(' ');
          if(action==='registered'&&Number(n)===rev){
            for(const i of ids)if(want[i-1])active.set(+i,want[i-1]);
            report();
          }else if(action==='press'&&!paused&&active.has(+n))send(active.get(+n).message);
        });
        last='';update();
      });
      return;
    }
    last=signature;
    worker.stdin.write([++rev,...rows.map(x=>x.code)].join(' ')+'\n');
  }
  events.on('state',state=>{want=bindings(state?.settings,state?.cpm&&state.cpmHotkeys);update()});
  events.on('hotkeys',p=>{paused=p;update()});
  events.on('noControl',()=>{want=[];paused=false;update()});
  events.on('stopKeys',()=>{want=[];worker?.stdin.end()});
}
module.exports={install,available,accelerator,bindings};

