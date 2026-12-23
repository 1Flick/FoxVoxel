'use strict';
// The renderer cannot supply a URL, command, GPU type, executable or destination.
const path=require('node:path'),fs=require('node:fs'),fsp=fs.promises;
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {Readable,Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const info='https://www.nvidia.com/en-us/geforce/broadcasting/broadcast-sdk/resources/';
const sizes=Object.freeze({turing:1324834184,ampere:1344314200,ada:1330863768,blackwell:1347983656});
function choose(gpus){
  for(const gpu of gpus){
    if(!/NVIDIA/i.test(gpu)||!/RTX/i.test(gpu))continue;
    const m=/GeForce RTX\s*(20|30|40|50)\d{2}\b/i.exec(gpu);
    const arch=m?({'20':'turing','30':'ampere','40':'ada','50':'blackwell'})[m[1]]:
      /\bBlackwell\b/i.test(gpu)?'blackwell':/\bAda\b/i.test(gpu)?'ada':
      /\bQuadro RTX\b/i.test(gpu)?'turing':/\bRTX A\d{4}\b/i.test(gpu)?'ampere':null;
    if(arch){
      const file='nvidia_ar_sdk_installer_v0.8.7_'+arch+'.exe';
      return {gpu,file,bytes:sizes[arch],url:'https://international.download.nvidia.com/Windows/broadcast/sdk/AR/'+file};
    }
  }
  return null;
}
async function ps(command,env={}){
  const {stdout}=await promisify(execFile)(powershell,['-NoProfile','-NonInteractive','-Command',command],
    {windowsHide:true,timeout:45000,env:{...process.env,PSModulePath:path.join(path.dirname(powershell),'Modules'),...env}});
  return stdout.trim();
}
async function adapters(){
  return (await ps("Get-CimInstance Win32_VideoController -ErrorAction Stop | ForEach-Object { $_.Name }")).split(/\r?\n/);
}
async function trusted(file){
  const result=await ps(String.raw`$s=Get-AuthenticodeSignature -LiteralPath $env:FOX_NVIDIA_FILE -ErrorAction Stop; if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match '(?:^|, )O="?NVIDIA Corporation"?(?:,|$)'){ 'OK' }`,{FOX_NVIDIA_FILE:file});
  return result==='OK';
}

async function download(spec,folder,signal,report,request=fetch,check=trusted){
  const res=await request(spec.url,{redirect:'error',signal});
  if(!res.ok||Number(res.headers.get('content-length'))!==spec.bytes){
    await res.body?.cancel();throw Error('SIZE');
  }
  const target=path.join(folder,spec.file);
  const partial=target+'.part.exe';
  let total=0,last=-1;
  const meter=new Transform({transform(chunk,encoding,done){
    total+=chunk.length;
    if(total>spec.bytes)return done(Error('SIZE'));
    const p=Math.floor(100*total/spec.bytes);
    if(p!==last){last=p;report(p)}
    done(null,chunk);
  }});
  try{
    await pipeline(Readable.fromWeb(res.body),meter,fs.createWriteStream(partial,{flags:'wx'}),{signal});
    if(total!==spec.bytes)throw Error('SIZE');
    if(process.platform==='win32')await fsp.writeFile(partial+':Zone.Identifier','[ZoneTransfer]\r\nZoneId=3\r\nHostUrl='+spec.url+'\r\n');
    if(!await check(partial))throw Error('SIGNATURE');
    signal.throwIfAborted();
    await fsp.rename(partial,target);
    return target;
  }catch(e){await fsp.rm(partial,{force:true}).catch(()=>{});throw e}
}

async function offer({pt,ask,downloads,signal,progress,detect=adapters,get=download}){
  const t=(a,b)=>pt?a:b;
  const gpus=await detect();
  const spec=choose(gpus);
  if(!spec)return {state:gpus.some(g=>/NVIDIA.*RTX/i.test(g))?'unknown':'unsupported'};
  signal.throwIfAborted();
  const size=(spec.bytes/1e9).toFixed(2);
  const result=await ask({
    type:'question',title:'FoxVoxel · NVIDIA Broadcast',defaultId:1,cancelId:1,
    buttons:[t('Baixar da NVIDIA','Download from NVIDIA'),t('Cancelar','Cancel')],
    message:t('Falta o componente de rastreamento facial da NVIDIA.','The NVIDIA face tracking component is missing.'),
    detail:spec.gpu+'\nNVIDIA AR SDK 0.8.7 · '+size+' GB\n\n'+
      t('Baixar o instalador oficial para Downloads? O FoxVoxel não vai executá-lo. Depois de instalar, selecione o modelo RTX de novo.',
        'Download the official installer to Downloads? FoxVoxel will not run it. After installation, select the RTX model again.')+
      '\n\ninternational.download.nvidia.com'
  });
  if(result.response!==0)return {state:'cancelled'};
  signal.throwIfAborted();
  const dir=await fsp.mkdtemp(path.join(downloads,'FoxVoxel-NVIDIA-'));
  try{
    progress(0);
    const file=await get(spec,dir,signal,progress);
    return {state:'ready',file};
  }catch(e){await fsp.rmdir(dir).catch(()=>{});throw e}
}

function attach({main,ipcMain,origin,app,dialog,shell}){
  let active=null;
  const stop=()=>active?.abort();
  main.on('closed',stop);
  main.webContents.on('render-process-gone',stop);
  ipcMain.handle('fox:driver',async(e,action,pt)=>{
    if(main.isDestroyed()||e.sender!==main.webContents||!e.senderFrame||
       e.senderFrame!==main.webContents.mainFrame||e.senderFrame.url!==origin+'/')return 'error';
    if(action==='cancel'){stop();return 'cancelled'}
    if(action==='help'){await shell.openExternal(info);return 'help'}
    if(action!=='offer'||active||process.platform!=='win32')return 'error';
    const job=active=new AbortController();
    const timer=setTimeout(stop,30*60*1000);
    try{
      const result=await offer({pt:pt===true,ask:opts=>dialog.showMessageBox(main,opts),
        downloads:app.getPath('downloads'),signal:job.signal,progress:p=>{
          if(!main.isDestroyed())main.webContents.send('fox:driver-progress',p);
        }});
      if(result.state==='ready')shell.showItemInFolder(result.file);
      return result.state;
    }catch(e){
      return job.signal.aborted?'cancelled':e.message==='SIGNATURE'?'signature':'error';
    }finally{clearTimeout(timer);active=null}
  });
}
module.exports={attach,choose,adapters,download,offer,trusted};
