import {faceOptions} from './cpm-look.js';
import {markEyes,colorEyes} from './cpm-iris.js';
import * as T from 'three';

const clamp=(v,lo=0,hi=1)=>Math.min(hi,Math.max(lo,v||0));
const words=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[_-]/g,' ');
const blank=()=>[0,0,0,0,0,0,255,255,255,1,1,1,true];
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
export function profile(c,settings) {
  const m=settings.cpmMotion;
  const key=settings.trackingProfiles?.entries?.[c.trackingId]?.cpmKey||'file:'+c.name;
  return m.profiles[key]??={horizontal:'auto',vertical:'auto',blink:'auto',mouth:'auto',extra:'off',extraValue:1};
}
function bindings(def,p) {
  const choose=(k,re,pose)=>p[k]==='off'?null:p[k]!=='auto'?def.clips.find(c=>c.id===p[k]):
    def.clips.find(c=>re.test(words(c.name))) ||
    def.clips.filter(c=>c.pose===pose&&pose&&(!pose.startsWith('head_rotation')||score(c)>0)).sort((a,b)=>score(b)-score(a))[0];
  function score(c){return c.tracks.reduce((n,t)=>n+(t.node.partIndex===0&&t.node.size?.[0]<=2&&t.node.size?.[1]<=3?10:0),0)-c.tracks.length*.1;}
  const x=choose('horizontal',/(?:eye|look|olhar|pupil|iris|gaze).*(?:horizontal|[ .]x$|yaw)/,'head_rotation_yaw');
  const y=choose('vertical',/(?:eye|look|olhar|pupil|iris|gaze).*(?:vertical|[ .]y$|pitch)/,'head_rotation_pitch');
  const blink=choose('blink',/eyes? closed|close[sd]? eyes?|olhos? fechad|blink|pisca/);
  const mouth=choose('mouth',/speaking|talking|mouth open|jaw open|boca|falando|^fala$|^talk$|^mouth$/,'speaking');
  const extra=def.clips.find(c=>c.id===p.extra);
  const lids=new Set(blink?.tracks.map(t=>t.node));
  const idle=def.clips.filter(c=>(c.pose==='global'||c.pose==='standing')&&![x,y,blink,mouth,extra].includes(c));
  return {x,y,blink,mouth,extra,idle,lids};
}
function at(arr,f,loop,base,step,angle) {
  const n=arr.length,u=clamp(f)*(loop?n:n-1),i=Math.floor(u);
  const a=arr[i%n]??base,b=arr[(i+1)%n]??base;
  if(step||n===1)return a;
  return a+(angle?wrap(b-a):b-a)*(u-i);
}
function frame(clip,f,loop=false,skip=null,pupil=-1){
  if(!clip)return;
  for(const tr of clip.tracks){
    const r=tr.node.rec;
    if(!r||skip?.has(tr.node))continue;
    const add=tr.add??clip.add;
    tr.channels.forEach((arr,k)=>{
      if(!arr?.length)return;
      const color=k>=6&&k<9;
      if(color&&tr.node.color==null)return;
      const base=add&&k<6?0:add&&k>=9&&k<12?1:r.base[k];
      let v=at(arr,f,loop,base,k===12||clip.step||arr.kind==='no_interpolate',k>=3&&k<6);
      // Many CPM gaze clips have long flat steps and a narrow neutral zone.
      // Use their real extrema, retaining the central rest position.
      if(k===pupil&&arr.length>2&&!clip.step){
        const start=arr[0]??base,end=arr.at(-1)??base;
        if(Math.abs(start-end)>.05){
          const mid=arr[Math.floor(arr.length/2)]??base;
          v=mid+Math.abs(f*2-1)*((f<.5?start:end)-mid);
        }
      }
      if(!Number.isFinite(v)&&typeof v!=='boolean')return;
      if(k===12||color||!add)r.val[k]=v;
      else if(k<6)r.val[k]+=v;
      else r.val[k]*=v||1;
    });
  }
}
function mouthTime(c,open){
  if(!c||!open)return 0;
  // Some exported lip cycles have silent frames at BOTH ends.
  const vis=c.tracks.map(t=>t.channels[12]).filter(a=>a?.length);
  const n=vis[0]?.length;
  if(n>2&&vis.every(a=>a[0]===a[n-1])&&vis.every(a=>a.length===n)){
    const active=[];
    for(let i=1;i<n;i++)if(vis.some(a=>a[0]!==a[i]))active.push(i);
    if(active.length){
      const half=active.filter(i=>i<=n/2);
      const list=half.length?half:active;
      return list[Math.round(open*(list.length-1))]/(n-1);
    }
  }
  return open;
}
export function record(c,parent,origin,bind){
  const base=blank();
  base.splice(0,6,...(c.pos||[0,0,0]),...(c.rot||[0,0,0]));
  if(c.color!=null)base.splice(6,3,c.color>>16&255,c.color>>8&255,c.color&255);
  if(c.scale)base.splice(9,3,...c.scale);
  base[12]=c.part!=null?c.show:!c.hidden;
  return c.rec={base,val:base.slice(),parent,origin,bindInv:bind.clone().invert(),
    current:new T.Matrix4(),delta:new T.Matrix4(),normal:new T.Matrix3(),root:c.part!=null};
}
const rot=new T.Euler(),q=new T.Quaternion(),v=new T.Vector3(),scale=new T.Vector3(),tint=new T.Color();
// Native gaze keyframes may extend past the head. Work in head space,
// after the parent chain, and move the whole iris instead of flattening vertices.
function limitPupil(r){
  const {center,half,box,side,floor}=r.pupilBox,a=r.current.elements;
  for(let i=0;i<2;i++){
    const j=i+12;
    const mid=a[j]+a[i]*center[0]+a[i+4]*center[1]+a[i+8]*center[2];
    const radius=Math.abs(a[i])*half[0]+Math.abs(a[i+4])*half[1]+Math.abs(a[i+8])*half[2];
    let lo=(i?box.min.y:side>0?0:box.min.x)+radius+.04;
    const hi=(i?box.max.y:side<0?0:box.max.x)-radius-.04;
    if(i&&floor!=null)lo=Math.max(lo,floor+Math.min(.3,radius*.3));
    a[j]+=(lo<=hi?clamp(mid,lo,hi):(lo+hi)/2)-mid;
  }
}
function poseRecords(records){
  for(const r of records){
    const a=r.val;
    q.setFromEuler(rot.set(a[3],a[4],a[5],'ZYX'));
    r.current.compose(v.set(a[0],a[1],a[2]),q,scale.set(a[9],a[10],a[11])).premultiply(r.parent?.current||r.origin);
    if(r.pupilBox&&a[12])limitPupil(r);
    r.visible=(r.parent?.visible??true)&&(r.root||a[12]);
    r.delta.multiplyMatrices(r.current,r.bindInv);r.normal.getNormalMatrix(r.delta);
  }
}
function deform(mesh,wink,closed){
  const data=mesh.userData.motion;
  if(!data)return;
  const {position,normal,color}=mesh.geometry.attributes;
  let dirty=false;
  for(const {r,from,to,vanilla,last,side} of data.spans){
    if(wink&&((side===wink)!==closed))continue;
    const visible=r.visible&&(!vanilla||r.val[12]),a=r.val,el=r.delta.elements;
    if(last[16]===+visible&&last[17]===a[6]&&last[18]===a[7]&&last[19]===a[8]&&el.every((x,i)=>x===last[i]))continue;
    last.set(el);last[16]=+visible;last[17]=a[6];last[18]=a[7];last[19]=a[8];
    dirty=true;
    tint.setRGB(clamp(a[6]/255),clamp(a[7]/255),clamp(a[8]/255),T.SRGBColorSpace);
    for(let i=from;i<to;i++){
      if(!visible){position.setXYZ(i,0,0,0);continue;}
      v.fromArray(data.pos,i*3).applyMatrix4(r.delta);
      position.setXYZ(i,v.x,v.y,v.z);
      v.fromArray(data.norm,i*3).applyNormalMatrix(r.normal);
      normal.setXYZ(i,v.x,v.y,v.z);
      color.setXYZ(i,tint.r,tint.g,tint.b);
    }
  }
  if(dirty)position.needsUpdate=normal.needsUpdate=color.needsUpdate=true;
}
export function initMotion(c,settings){
  const records=[];
  function visit(node){if(node.rec)records.push(node.rec);node.children.forEach(visit);}
  c.def.roots.forEach(visit);
  for(const mesh of c.meshes){
    const d=mesh.userData.motion;
    if(!d)continue;
    const attr=mesh.geometry.attributes;
    d.pos=attr.position.array.slice();d.norm=attr.normal.array.slice();
    mesh.frustumCulled=false;
  }
  const motion=c.motion={records};
  configure(c,settings);
  return motion;
}
function signature(p){return [p.horizontal,p.vertical,p.blink,p.mouth,p.extra].join(':');}
function features(...clips){
  const set=new Set();
  for(const clip of clips)for(const {node:n} of clip?.tracks||[]){
    if(n.partIndex===0&&n.rec&&!n.rec.root&&n.size?.[1]<=3.5&&n.size[2]<=1)set.add(n);
  }
  return set;
}
function resize(nodes,o,hide){
  for(const n of nodes){
    const a=n.rec.val;
    if(hide){a[12]=false;continue;}
    for(let i=0;i<2;i++){
      const scale=i?o.h:o.w;
      const center=n.offset[i]+n.size[i]*(n.meshScale?.[i]??1)*.5;
      a[i]+=center*a[9+i]*(1-scale)+(i?o.y:o.x+Math.sign(n.pos[0]+center)*(o.gap||0));
      a[9+i]*=scale;
    }
  }
}
function configure(c,settings){
  const p=profile(c,settings),m=c.motion;
  m.bind=bindings(c.def,p);m.key=signature(p);
  const {x,y,blink,mouth}=m.bind;
  for(const n of m.pupils||[])n.rec.pupilBox=null;
  m.pupils=features(x,y);m.lips=features(mouth);
  const box=c.def.faceBounds,cut=c.surface?.socketBottom;
  if(box)for(const n of m.pupils){
    if(n.size[0]>3.5||!n.size[0]||!n.size[1])continue;
    const half=n.size.map((v,i)=>v*(n.meshScale?.[i]??1)/2);
    // Some gaze clips also animate tiny accessory particles outside the face.
    if(Math.max(Math.abs(half[0]),Math.abs(half[1]))<.125)continue;
    const center=n.offset.map((v,i)=>v+half[i]);
    const side=Math.sign(new T.Vector3(...center).applyMatrix4(n.rec.bindInv.clone().invert()).x);
    if(side)n.rec.pupilBox={center,half,side,box,floor:cut==null?null:box.max.y-cut*(box.max.y-box.min.y)};
  }
  markEyes(c,m.pupils);
  m.mode=(x||y?'Pupilas CPM':'Pupilas UV')+' · '+(blink?'piscar CPM':'piscar UV')+' · '+(mouth?'fala CPM':'fala UV');
}
export function animate(c,settings,input,pose,noMouth){
  const m=c.motion,s=settings.cpmMotion,p=profile(c,settings);
  if(m.key!==signature(p))configure(c,settings);
  const {x,y,blink,mouth,extra,idle,lids}=m.bind;
  const look=faceOptions(p),e=look.eyes,b=look.mouth;
  const active=s.enabled&&!settings.model.cpmFace;
  const eyes=active&&e.on&&e.style==='native',lips=active&&b.on&&b.style==='native';
  const time=pose.cpmTime??pose.t??0;
  const gx=clamp(input.gx*s.gain*(s.invertX?-1:1),-1,1);
  const gy=clamp(input.gy*s.gain*(s.invertY?-1:1),-1,1);
  const open=noMouth?0:clamp(Math.max(input.open,input.level*.28,pose.expr?.jaw||0)*s.jawGain);
  const left=input.lidL,right=input.lidR;
  const playing=pose.gestureModel===c.name?pose.gestures:null;
  const closeL=!!(eyes&&blink&&left>.56),closeR=!!(eyes&&blink&&right>.56);
  const wink=closeL===closeR?0:closeL?1:-1;
  colorEyes(m,e,eyes);
  // A one-sided blink needs two evaluations of the original clip. Each
  // writes only its own spans; the body keeps the normal (open) pose.
  function applyPose(closed){
    for(const r of m.records)for(let k=0;k<13;k++)r.val[k]=r.base[k];
    if(s.enabled&&s.idle)for(const clip of idle)if(!playing?.[clip.id])frame(clip,(time*1000/Math.max(1,clip.duration))%1,true,lids);
    if(s.enabled&&extra&&!playing?.[extra.id])frame(extra,p.extraValue);
    if(eyes){
      if(x)frame(x,(1+(x.pose==='head_rotation_yaw'?-gx:gx))/2,false,null,0);
      if(y)frame(y,(1-gy)/2,false,null,1);
      if(closed)frame(blink,1);
    }
    if(lips&&mouth&&open>.015)frame(mouth,mouthTime(mouth,open));
    // Manual expressions take precedence over automatic channels on the same cubes.
    if(playing)for(const clip of c.def.clips){
      const item=playing[clip.id];
      if(item&&Number.isFinite(item.f))frame(clip,item.f,!!item.loop);
    }
    if(active&&e.on)resize(m.pupils,e,!eyes);
    if(lips)resize(m.lips,b,false);
    if(m.records.length){poseRecords(m.records);for(const mesh of c.meshes)deform(mesh,wink,closed);}
  }
  applyPose(closeL&&closeR);
  if(wink)applyPose(true);
  c.surface?.update(s,active&&s.paint,{
    socketFill:active&&e.on&&!eyes&&e.patchSockets&&m.pupils.size?(look.skin||c.surface.tone):null,
    gx:eyes&&!x&&p.horizontal!=='off'?gx:0,gy:eyes&&!y&&p.vertical!=='off'?gy:0,
    left:eyes&&!blink&&p.blink!=='off'?left:0,right:eyes&&!blink&&p.blink!=='off'?right:0,
    open:lips&&!mouth&&p.mouth!=='off'?open:0,smile:input.smile,
    eye:eyes&&!m.pupils.size?e:null,lip:lips&&!mouth?b:null
  });
  return {look,gx,gy,left,right,open,level:input.level,smile:input.smile};
}
