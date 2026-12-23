'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {eligible}=require('../electron/web-store.cjs');
const {webName,limit}=require('../electron/updates.cjs');
const pkg=require('../package.json');
process.chdir(path.resolve(__dirname,'..'));
// A native change or a new dependency requires the full installer. Exclude the
// release number so a renderer-only update is compatible with its installed host.
const digest=crypto.createHash('sha256');
const native=['electron','native','scripts/get-models.js','scripts/shortcuts.cjs','server.js',
  'src/capes.json','tools/prepare-engines.ps1','build.ps1','tools/assemble.cjs'];
const add=(n,b)=>digest.update(JSON.stringify([n,b.length])).update(b);
function files(dir){
  return fs.readdirSync(dir,{recursive:true}).map(n=>dir+'/'+n.replaceAll('\\','/')).sort()
    .filter(n=>fs.lstatSync(n).isFile());
}
for(const dir of native)for(const n of fs.statSync(dir).isDirectory()?files(dir):[dir])add(n,fs.readFileSync(n));
const lock=require('../package-lock.json');
delete lock.packages[''].version;
add('dependencies',Buffer.from(JSON.stringify(lock.packages)));
const runtime=digest.digest('hex');
const content={};
for(const n of ['index.html',...files('src')]){
  if(eligible(n))content[n]=fs.readFileSync(n).toString('base64');
  else if(!['src/capes.json','src/FoxVoxel.ico'].includes(n))throw Error('Unknown asset: '+n);
}
const version=pkg.version;
const raw=Buffer.from(JSON.stringify({format:1,version,runtime,files:content}));
const packed=zlib.gzipSync(raw,{level:9});
if(raw.length>32*1024*1024||packed.length>limit)throw Error('Web package too large');
fs.mkdirSync('dist',{recursive:true});
fs.mkdirSync('build',{recursive:true});
fs.writeFileSync('dist/'+webName(version),packed);
fs.writeFileSync('build/runtime-id.json',JSON.stringify(runtime));
console.log('Web release',version,Object.keys(content).length,'assets',packed.length,'bytes, host',runtime);
