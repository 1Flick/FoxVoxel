import { contentId } from './tracking-profiles.js';
import { paintLook } from './cpm-look.js';
import { record, initMotion, animate } from './cpm-motion.js';
import { surface } from './cpm-surface.js';
import * as T from 'three';
import { unzipSync } from '/vendor/fflate/esm/browser.js';
import { directions, parseCPM } from './cpm-format.mjs';

const names=['head','body','leftArm','rightArm','leftLeg','rightLeg'];
const zero=[0,0,0], unit=[1,1,1];
// CPM origin is the neck. In the VTuber rig the body group starts at the waist.
const base=[
  [[-4,-8,-4],[8,8,8],[0,0],[32,0]],
  [[-4,0,-2],[8,12,4],[16,16],[16,32]],
  [[-1,-2,-2],[4,12,4],[32,48],[48,48]],
  [[-3,-2,-2],[4,12,4],[40,16],[40,32]],
  [[-2,0,-2],[4,12,4],[16,48],[0,48]],
  [[-2,0,-2],[4,12,4],[0,16],[0,32]],
];
const corners=[[5,4,0,1],[3,2,6,7],[1,0,2,3],[4,5,7,6],[5,1,3,7],[0,4,6,2]];
function transform(parent,c) {
  const [x,y,z]=c.rot || zero;
  return new T.Matrix4().compose(new T.Vector3(...(c.pos || zero)),
    new T.Quaternion().setFromEuler(new T.Euler(x,y,z,'ZYX')),new T.Vector3(...(c.scale || unit))).premultiply(parent);
}
function rects(c) {
  const ts=Math.abs(c.tex || 1), u=(c.u || 0)*ts, v=(c.v || 0)*ts;
  const [x,y,z]=c.size.map(n=>Math.ceil(n*ts));
  if (c.single) {
    const w=x||z, h=y||z;
    return directions.map(()=>[u,v,u+w,v+h]);
  }
  const a=u+z,b=a+x,d=b+z,t=v+z;
  return [[a,v,b,t],[b,t,b+x,v],[a,t,b,t+y],[d,t,d+x,t+y],[b,t,d,t+y],[u,t,a,t+y]];
}
// Split surfaces at both sides of the elbow. Without these rows a long cuboid
// would shear from shoulder to wrist when the webcam detects a bent arm.
function split(poly,y,axis=1) {
  if (!poly.some(v=>v[axis]>y) || !poly.some(v=>v[axis]<y)) return [poly];
  const hi=[],lo=[];
  for (let i=0;i<poly.length;i++) {
    const a=poly[i],b=poly[(i+1)%poly.length];
    if (a[axis]>=y) hi.push(a);
    if (a[axis]<=y) lo.push(a);
    if ((a[axis]-y)*(b[axis]-y)<0) {
      const t=(y-a[axis])/(b[axis]-a[axis]);
      const v=a.map((n,j)=>n+t*(b[j]-n));
      hi.push(v);lo.push(v);
    }
  }
  return [hi,lo];
}
class Batch {
  constructor(part,textured,glow,joint) {
    Object.assign(this,{part,textured,glow,joint,positions:[],uv:[],colors:[],indices:[],spans:[]});
  }
  face(poly,color) {
    const j=this.joint;
    const faces=j==null ? [poly] : split(poly,j+.5).flatMap(p=>split(p,j-.5));
    for (const face of faces) {
      const start=this.positions.length/3;
      for (const [x,y,z,u,v] of face) {
        this.positions.push(x,y,z); this.uv.push(u,v); this.colors.push(color.r,color.g,color.b);
      }
      for (let k=2;k<face.length;k++) this.indices.push(start,start+k-1,start+k);
    }
  }
  span(r,from,vanilla,side=0){
    const to=this.positions.length/3,last=this.spans.at(-1);
    if(to===from)return;
    if(last?.r===r&&last.to===from&&last.side===side&&last.vanilla===vanilla)last.to=to;
    else this.spans.push({r,from,to,vanilla,side,last:new Float64Array(20).fill(NaN)});
  }
  cube(c,matrix,def,mode,r,vanilla) {
    const delta=c.inflate || 0, sc=c.meshScale || unit;
    const min=c.offset.map(n=>n-delta),max=c.offset.map((n,i)=>n+c.size[i]*sc[i]+delta);
    const mirror=c.tex<0 && !c.faces;
    if (mirror) [min[0],max[0]]=[max[0],min[0]];
    const points=Array.from({length:8},(_,n)=>new T.Vector3(n&1?max[0]:min[0],n&2?max[1]:min[1],n&4?max[2]:min[2]).applyMatrix4(matrix));
    const defaults=rects(c), color=new T.Color(c.color ?? 0xffffff);
    directions.forEach((key,f)=>{
      if(mode==='front' ? key!=='north' : mode==='other' && key==='north')return;
      const face=c.faces?.[key];
      if (c.faces && !face) return;
      const [sx,sy,ex,ey]=face ? [face.sx,face.sy,face.ex,face.ey] : defaults[f];
      const rot=Number(face?.rot || 0)/90;
      if (![sx,sy,ex,ey].every(Number.isFinite) || !Number.isInteger(rot)) throw Error('UV CPM inválida');
      const poly=corners[f].map((index,i)=>{
        const p=points[index], k=(i+rot+3)%4;
        return [p.x,p.y,p.z,mode==='front'?+(k>=2):(k<2?sx:ex)/def.width,mode==='front'?+(k===1||k===2):(k===0||k===3?sy:ey)/def.height];
      });
      if(mirror)poly.reverse();
      if(!r||this.part!==0){this.face(poly,color);return;}
      // Some lids are a single textured plane spanning both eyes. Split on
      // the head's local centre line once, interpolating UVs at the seam.
      for(const half of split(poly,0,0)){
        const from=this.positions.length/3;
        this.face(half,color);
        this.span(r,from,vanilla,half.some(v=>v[0]>0)?1:-1);
      }
    });
  }
  mesh(texture,settings) {
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(this.positions,3));
    geo.setAttribute('uv',new T.Float32BufferAttribute(this.uv,2));
    geo.setAttribute('color',new T.Float32BufferAttribute(this.colors,3));
    geo.setIndex(this.indices); geo.computeVertexNormals();
    const opts={map:this.textured ? texture : null,vertexColors:true,side:T.DoubleSide,alphaTest:0.12};
    const mat=this.glow || settings.shading==='unlit' ? new T.MeshBasicMaterial(opts) :
      new T.MeshStandardMaterial({...opts,roughness:settings.roughness});
    if (this.joint==null) return new T.Mesh(geo,mat);
    const idx=[],weights=[];
    for (let i=1;i<this.positions.length;i+=3) {
      const w=T.MathUtils.clamp(this.joint+.5-this.positions[i],0,1);
      idx.push(0,1,0,0); weights.push(1-w,w,0,0);
    }
    geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(idx,4));
    geo.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
    const mesh=new T.SkinnedMesh(geo,mat), upper=new T.Bone(), elbow=new T.Bone();
    elbow.position.set(this.part>=4?0:(this.part===2 ? 1 : -1)*this.armOffset,this.joint,0);
    upper.add(elbow); mesh.add(upper); mesh.bind(new T.Skeleton([upper,elbow]));
    mesh.frustumCulled=false;
    return mesh;
  }
}
function rootVisible(r){return !r||r.base[12];}
function batches(def,settings) {
  const list=new Map();
  let count=0,front=null;
  def.eyeShell=0;def.faceBounds=null;
  function draw(part,c,m,depth=0,parent=null,vanilla=false) {
    if (c.hidden && !c.animated) return;
    if (++count>10000 || depth>100) throw Error('Hierarquia CPM excede o limite');
    const matrix=transform(m,c);
    if (!matrix.elements.every(n=>Number.isFinite(n)&&Math.abs(n)<1e7)) throw Error('Transformação CPM inválida');
    const r=vanilla?parent:(parent||c.animated?record(c,parent,m,matrix):null);
    if (c.size?.some(n=>n>0)) {
      // An inflated outer skin may sit in front of the default z=4.03 face.
      // Measure just head-sized shells, ignoring masks, hats and small props.
      if(part===0&&!c.hidden&&c.inflate>0&&c.size[0]>=7&&c.size[1]>=5&&c.size[2]>=7){
        const z=new T.Vector3(0,0,c.offset[2]-c.inflate).applyMatrix4(matrix).z;
        if(z>4&&z<=5)def.eyeShell=Math.max(def.eyeShell,z);
      }
      let isFace=false;
      if (!front && (!vanilla || rootVisible(r)) && part===0 && c.tex>0 && c.size.every(n=>Math.abs(n-8)<.02) && !c.hidden && !c.inflate) {
        const f=c.faces?.north;
        const [x,y,u,v]=f?[f.sx,f.sy,f.ex,f.ey]:rects(c)[2];
        if ((!c.faces||f) && !Number(f?.rot) && u>x && v>y) {
          const box=new T.Box3().setFromPoints([new T.Vector3(...c.offset),
            new T.Vector3(...c.offset.map((v,i)=>v+c.size[i]*(c.meshScale?.[i]??1)))]).applyMatrix4(matrix);
          def.faceBounds=box;
          front=[x/def.width,y/def.height,(u-x)/def.width,(v-y)/def.height];isFace=true;
        }
      }
      for(const mode of isFace?['other','front']:['all']){
      const key=[part,!!c.tex,!!c.glow,mode==='front'].join(':');
      const joint=part===4||part===5 ? -5.5 : settings.elbows && (part===2 || part===3) ? -T.MathUtils.clamp(Math.round(settings.elbowRow),1,10) : null;
      if (!list.has(key)) list.set(key,new Batch(part,!!c.tex,!!c.glow,joint));
      list.get(key).armOffset=def.slim ? 0.5 : 1;
      const batch=list.get(key),from=batch.positions.length/3;
      if(mode==='front')batch.front=front;
      batch.cube(c,matrix,def,mode,r,vanilla);
      if(r&&part!==0)batch.span(r,from,vanilla);
      }
    }
    for (const child of c.children || []) draw(part,child,matrix,depth+1,r);
  }
  for (const root of def.roots) {
    const p=root.part;
    const origin=new T.Matrix4().makeScale(1,-1,-1);
    if (p===1) origin.setPosition(0,12,0);
    const m=transform(origin,root);
    const r=root.animated?record(root,null,origin,m):null;
    if (root.show || root.showAnimated) {
      const [offset,size,inner,outer]=base[p];
      const c={offset:[...offset],size:[...size],tex:1,u:inner[0],v:inner[1]};
      if (def.slim && (p===2 || p===3)) { c.size[0]=3; if (p===3) c.offset[0]=-2; }
      draw(p,c,m,0,r,true);
      if (settings.showOuter) draw(p,{...c,u:outer[0],v:outer[1],inflate:p===0 ? 0.5 : 0.25},m,0,r,true);
    }
    for (const c of root.children) draw(p,c,m,0,r);
  }
  const result=[...list.values()].filter(b=>b.indices.length);
  if (!result.length) throw Error('CPM sem cubos visíveis na pose inicial');
  return result;
}
export function readFile(file) {
  if (file.size>12e6) throw Error('Limite de 12 MB por arquivo CPM');
  return new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>resolve({name:file.name, data:r.result.split(',')[1]});
    r.onerror=()=>reject(r.error); r.readAsDataURL(file);
  });
}
export async function loadCPM(source,settings) {
  if (!source) return null;
  if (typeof source.data!=='string'||source.data.length>16e6||typeof source.name!=='string') throw Error('Dados CPM inválidos');
  const bytes=Uint8Array.from(atob(source.data),c=>c.charCodeAt(0));
  const def=parseCPM(bytes,unzipSync);
  const trackingId=await contentId('cpm',bytes);
  const built=batches(def,settings.model);
  let image;
  if (def.png?.length) {
    const b=def.png, view=new DataView(b.buffer,b.byteOffset,b.byteLength);
    if (b.length<24 || view.getUint32(0)!==0x89504e47 || view.getUint32(4)!==0x0d0a1a0a ||
      view.getUint32(12)!==0x49484452 || Math.max(view.getUint32(16),view.getUint32(20))>4096)
      throw Error('Textura CPM inválida ou maior que 4096 px');
    image=await createImageBitmap(new Blob([b],{type:'image/png'}));
  }
  return {def,image,source,name:source.name,meshes:[],built,trackingId};
}
export function detachCPM(avatar) {
  const c=avatar.cpm;
  if (!c) return;
  for (const mesh of c.meshes) {
    mesh.removeFromParent(); mesh.geometry.dispose(); mesh.material.dispose(); mesh.skeleton?.dispose();
  }
  c.surface?.tex.dispose(); c.surface=null; c.motion=null;
  c.meshes=[]; c.texture?.dispose(); avatar.cpm=null;
}
export function attachCPM(avatar,c,settings) {
  if (!c) return;
  const g=avatar.groups;
  for (const [key,mesh] of Object.entries(avatar.meshes)) if (key!=='cape') mesh.visible=false;
  g.leftArm.position.x=5; g.rightArm.position.x=-5;
  g.leftLeg.position.x=1.9; g.rightLeg.position.x=-1.9;
  const texture=new T.Texture(c.image || avatar.skin.canvas);
  texture.colorSpace=T.SRGBColorSpace; texture.flipY=false;
  texture.magFilter=texture.minFilter=T.NearestFilter; texture.generateMipmaps=false;
  texture.needsUpdate=true; c.texture=texture;
  for (const batch of c.built || batches(c.def,settings.model)) {
    if(batch.front)c.surface=surface(texture.image,batch.front);
    const mesh=batch.mesh(batch.front?c.surface.tex:texture,settings.model);
    if(batch.spans.length)mesh.userData.motion={spans:batch.spans};
    mesh.name='CPM:'+names[batch.part]; mesh.castShadow=mesh.receiveShadow=true;
    g[names[batch.part]].add(mesh); c.meshes.push(mesh);
  }
  c.built=null; avatar.cpm=c; initMotion(c,settings);
}
const shoulder=new T.Vector3();
export function updateCPM(avatar,settings,rig,input,noMouth,pose) {
  const info=animate(avatar.cpm,settings,input,pose,noMouth);
  // A CPM arm's pivot is at the inside edge, unlike the VTuber arm.
  // Rotate around the centre of the sleeve to keep a bent arm out of the torso.
  for (const side of ['left','right']) {
    const g=avatar.groups[side+'Arm'], sign=side==='left'?1:-1;
    const dx=sign*(avatar.cpm.def.slim ? .5 : 1);
    shoulder.set(dx,0,0).applyQuaternion(g.quaternion);
    const weight=pose.arms?.[side]?.w||0;
    g.position.set(sign*5+(dx-shoulder.x)*weight,10-shoulder.y*weight,-shoulder.z*weight);
  }
  for (const mesh of avatar.cpm.meshes) if (mesh.skeleton) {
    const g=avatar.groups;
    const leg=mesh.parent===g.leftLeg||mesh.parent===g.rightLeg;
    const side=mesh.parent===g.leftArm||mesh.parent===g.leftLeg?'left':'right';
    mesh.skeleton.bones[1].quaternion.copy((leg?avatar.knees:avatar.elbows)[side].quaternion);
  }
  const face=avatar.faceRig.inner;
  avatar.faceRig.outer.mesh.visible=false;
  const {eyes,mouth}=info.look;
  const inFront=!settings.model.cpmFace&&eyes.on&&eyes.style!=='native'&&eyes.front;
  const z=inFront?Math.max(settings.model.cpmFaceZ,avatar.cpm.def.eyeShell+.03):settings.model.cpmFaceZ;
  face.mesh.position.set(0,settings.model.cpmFaceY,z);
  face.mesh.scale.setScalar(settings.model.cpmFaceScale);
  if(settings.model.cpmFace){
    const parts={eyes:eyes.on&&rig.useEyes,mouth:mouth.on&&rig.useMouth&&!noMouth};
    face.update(rig,input,avatar.tone,settings.model,parts,parts);
  }else if(settings.cpmMotion.enabled){
    paintLook(face,info.look,avatar.cpm,info,settings.model,noMouth);
  }else face.mesh.visible=false;
}
