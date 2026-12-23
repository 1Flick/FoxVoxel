'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {rcedit}=require('rcedit');
const root=path.resolve(__dirname,'..');
process.chdir(root);
const pkg=require('../package.json'),version=pkg.version;
const m=/^(\d+)\.(\d+)\.(\d+)-fox\.(\d+)$/.exec(version);
if(!m || m.slice(1).some(x=>Number(x)>65535)) throw Error('Expected major.minor.patch-fox.build');
const numeric=m.slice(1).join('.'),peVersion=m.slice(1).join(',');
const dest='build/payload',app=dest+'/resources/app';
const put=(file,txt)=>fs.writeFileSync(file,txt);
const copy=(src,out)=>fs.cpSync(src,out,{recursive:true,filter:f=>{
 if(fs.lstatSync(f).isSymbolicLink())throw Error('Unexpected symlink: '+f);
 return true;
}});
async function main(){
 if(fs.existsSync(dest))throw Error('Start with a clean build directory');
 fs.mkdirSync(app,{recursive:true});
 for(const n of fs.readdirSync('build/runtime')){
   if(n==='resources')continue;
   copy('build/runtime/'+n,dest+'/'+(n==='electron.exe'?'FoxVoxel.exe':n));
 }
 assert.equal(fs.readFileSync(dest+'/version','utf8').trim(),'45.8.2');
 for(const f of ['index.html','server.js','electron','src','scripts/shortcuts.cjs','LICENSE','LICENSE-CPM.txt','PRIVACY.md','NOTICES.md'])copy(f,app+'/'+f);
 for(const id of ['face_landmarker','hand_landmarker','pose_landmarker_full','pose_landmarker_lite']){
   const name='models/'+id+'.task'; copy(name,app+'/'+name);
 }
 for(const [name,v] of Object.entries(pkg.dependencies)){
   const dir='node_modules/'+name;
   assert.equal(JSON.parse(fs.readFileSync(dir+'/package.json')).version,v);
   copy(dir,app+'/'+dir);
 }
 copy('build/runtime-id.json',app+'/runtime-id.json');
 put(app+'/package.json',JSON.stringify({name:pkg.name,productName:pkg.productName,version,main:pkg.main,type:pkg.type},null,2));
 put(dest+'/LEIA-ME.txt',fs.readFileSync('installer/LEIA-ME.txt','utf8').replace(/1\.2\.1-fox\.\d+/g,version));
 await rcedit(path.resolve(dest+'/FoxVoxel.exe'),{
   icon:path.resolve('src/FoxVoxel.ico'),'file-version':numeric,'product-version':numeric,
   'version-string':{ProductName:'FoxVoxel',FileDescription:'FoxVoxel',InternalName:'FoxVoxel',OriginalFilename:'FoxVoxel.exe',CompanyName:'1Flick',ProductVersion:numeric}
 });
 put('installer/version.nsh','!define VERSION "'+version+'"\n!define NUMVERSION "'+numeric+'"\n');
 put('build/controls.rc',[
  '1 VERSIONINFO','FILEVERSION '+peVersion,'PRODUCTVERSION '+peVersion,'FILEOS 0x40004','FILETYPE 2','BEGIN',
  ' BLOCK "StringFileInfo"',' BEGIN','  BLOCK "040904B0"','  BEGIN',
  '   VALUE "ProductName", "FoxVoxel\\0"','   VALUE "ProductVersion", "'+numeric+'\\0"',
  '   VALUE "FileDescription", "FoxVoxel installer controls\\0"','   VALUE "FileVersion", "'+numeric+'\\0"',
  '   VALUE "OriginalFilename", "FoxControls.dll\\0"','   VALUE "CompanyName", "1Flick\\0"',
  '  END',' END',' BLOCK "VarFileInfo"',' BEGIN','  VALUE "Translation", 0x0409, 1200',' END','END',''
 ].join('\r\n'));
 // Keep the private worker code and Python libraries outside the static file server.
 for(const file of ['python/python.exe','worker.py','nvface.py','osf/tracker.py','osf/LICENSE']){
   if(!fs.existsSync('build/fox-engines/'+file))throw Error('Run tools/prepare-engines.ps1 before building');
 }
 copy('build/fox-engines',dest+'/resources/fox-engines');
 const files=[],dirs=[];
 for(const f of fs.readdirSync(dest,{recursive:true}).sort()){
   const updaterKey=f===path.join('resources','app','electron','update-key.pem');
   if(updaterKey)assert.match(fs.readFileSync(path.join(dest,f),'utf8'),/^-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/);
   if(!updaterKey&&/["$\r\n]|(?:^|\\)(?:\.git|\.env|userdata)(?:\\|$)|\.(?:cpmmodel|cpmproject|pfx|pem|key|log)$/i.test(f))throw Error('Unexpected file: '+f);
   (fs.statSync(path.join(dest,f)).isDirectory()?dirs:files).push(f);
 }
 const lines=files.map(n=>'Delete "$INSTDIR\\'+n+'"').concat(dirs.sort((a,b)=>b.length-a.length).map(n=>'RMDir "$INSTDIR\\'+n+'"'));
 put('installer/manifest.nsh',lines.join('\r\n')+'\r\n');
 console.log('FoxVoxel',version,numeric,files.length,'files');
}
main().catch(e=>{console.error(e);process.exitCode=1});
