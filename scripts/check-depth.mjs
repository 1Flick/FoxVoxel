import fs from 'node:fs';
import assert from 'node:assert/strict';
const load=async file=>{
  const src=new URL('../src/'+file+'.js',import.meta.url);
  const tmp=new URL('./.depth-'+file+'.mjs',import.meta.url);
  fs.writeFileSync(tmp,fs.readFileSync(src,'utf8').replace("'./reach.js'","'./.depth-reach.mjs'").replace("'./motion-filter.mjs'","'../src/motion-filter.mjs'"));
  try{return await import(tmp.href)}finally{fs.unlinkSync(tmp)}
};
const reach=new URL('./.depth-reach.mjs',import.meta.url);
fs.copyFileSync(new URL('../src/reach.js',import.meta.url),reach);
let ArmFilter;
try{({ArmFilter}=await load('arms'))}finally{fs.unlinkSync(reach)}
const {rememberTracking,activateTracking}=await load('tracking-profiles');
const s={arms:{enabled:true,depthEnabled:true,depth:.6,screenLock:.9,minVisibility:.6,handDepth:true,smoothing:.55,aim:'wrist'},model:{elbows:true},tracking:{mirror:false,neutral:{}},legs:{},perf:{},animation:{},audio:{},cpmMotion:{}};
activateTracking(s,null,{trackingId:'png:test'});
s.arms.depthEnabled=false;rememberTracking(s,'png:test');
activateTracking(s,{trackingId:'cpm:test',name:'test'},null);
assert.equal(s.arms.depthEnabled,true);
activateTracking(s,null,{trackingId:'png:test'});
assert.equal(s.arms.depthEnabled,false);
const f=new ArmFilter(),image=[],world=[];
for(const [i,x,y,z,visibility] of [[11,.3,.4,0,1],[12,.7,.4,0,1],[13,.18,.58,-.18,.05],[15,.24,.47,-.44,1]]){
  image[i]={x,y,visibility};world[i]={x,y,z};
}
const frame=()=>f.update(image,world,s,1/30,4/3,[]).left;
assert.equal(frame().seen,false);
s.arms.depthEnabled=true;assert.equal(frame().mode,'wrist');
s.arms.depthEnabled=false;assert.equal(frame().w,0);
image[13].visibility=1;
const classic=frame().q.clone();
s.arms.depthEnabled=true;
assert(classic.angleTo(frame().q)>.01);
console.log('ok: independent PNG/CPM depth, hidden elbow, reset, classic vs enhanced');
