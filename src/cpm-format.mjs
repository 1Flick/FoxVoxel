import { jsonCPM, projectClips, binaryClips, bindClips } from './cpm-clips.mjs';
// CPM project v1 and local model containers (old DEFINITION and newer CUBES).
// Format reference: tom5454/CustomPlayerModels, shared/io, shared/parts and shared/model.
export const parts = ['head','body','left_arm','right_arm','left_leg','right_leg'];
export const directions = ['up','down','north','south','east','west'];
const maxNodes = 8192;
const axes = ['x','y','z'];
function check(ok, why='Arquivo CPM inválido ou incompleto') {
  if (!ok) throw new Error(why);
}
function finite(n) {
  check(Number.isFinite(n) && Math.abs(n) <= 1e6);
  return n;
}
function vec(v, def=0) { return axes.map(k => finite(v?.[k] ?? def)); }
function project(bytes, unzipSync) {
  let total = 0;
  const files = unzipSync(bytes, { filter(f) {
    if (!['config.json','skin.png'].includes(f.name) && !/^animations\/[^/]+\.json$/i.test(f.name)) return false;
    total += f.originalSize;
    check(total <= 32e6, 'Projeto descompactado muito grande');
    return true;
  }});
  check(files['config.json'], 'Projeto sem config.json');
  const cfg = jsonCPM(files['config.json']);
  check(Array.isArray(cfg.elements), 'Projeto CPM sem elementos');
  let count = 0;
  function node(e, depth=0) {
    check(++count <= maxNodes && depth < 100, 'Hierarquia CPM muito grande');
    const c = {id:e.storeID ?? parts.indexOf(e.id), name:e.name, pos:vec(e.pos), rot:vec(e.rotation).map(n=>n*Math.PI/180),
      children:(e.children || []).map(child=>node(child, depth+1))};
    if (!depth) return {...c, part:parts.indexOf(e.id), show:e.show !== false};
    return {...c, size:vec(e.size,1), offset:vec(e.offset), meshScale:vec(e.scale,1), scale:vec(e.rscale,1),
      tex:e.texture ? finite(e.textureSize ?? 1) * (e.mirror ? -1 : 1) : 0,
      u:finite(e.u ?? 0), v:finite(e.v ?? 0), inflate:finite(e.mcScale ?? 0), faces:e.faceUV,
      hidden:e.hidden, glow:e.glow, single:e.singleTex, color:!e.texture || e.recolor ? parseInt(e.color || '0',16)&0xffffff : undefined};
  }
  const roots = cfg.elements.filter(e=>parts.includes(e.id)).map(e=>node(e));
  check(roots.length, 'Projeto sem partes de jogador');
  return {roots, clips:projectClips(files), slim:cfg.skinType === 'slim', png:files['skin.png'], width:cfg.skinSize?.x ?? 64, height:cfg.skinSize?.y ?? 64};
}

class Reader {
  constructor(b) { this.b=b; this.i=0; }
  get remaining() { return this.b.length-this.i; }
  byte() { check(this.remaining>0); return this.b[this.i++]; }
  signed() { return this.byte()<<24>>24; }
  short() { return (this.signed()<<8) | this.byte(); }
  take(n) { check(n>=0 && n<=this.remaining); this.i+=n; return this.b.subarray(this.i-n,this.i); }
  block() { return this.take(this.int()); }
  int(signed=false) {
    let b=this.byte(), n=b & (signed ? 63 : 127), shift=signed ? 6 : 7;
    const sign=signed && (b&64) ? -1 : 1;
    while (b & 128) {
      check(shift<32);
      b=this.byte(); n+=(b&127)*2**shift; shift+=7;
    }
    return sign*(n|0);
  }
  rgb() { return this.byte()<<16 | this.byte()<<8 | this.byte(); }
  vec() { return axes.map(()=>this.int(true)/682); }
  fixed() { return axes.map(()=>this.short()/682); }
  angles() { return axes.map(()=>this.short()*Math.PI*2/65535); }
}
function checked(bytes) {
  check(bytes.length>=3 && bytes[0]===0x53, 'Cabeçalho CPM inválido');
  const payload=bytes.subarray(1,-2);
  let sum=0;
  for (const b of payload) sum+=b;
  check((sum&65535)===(bytes.at(-2)*256+bytes.at(-1)), 'Checksum CPM inválido');
  return new Reader(payload);
}
function cube(r, legacy) {
  const c={children:[]};
  if (legacy) {
    c.size=axes.map(()=>r.byte()/10); c.pos=r.fixed(); c.offset=r.fixed(); c.rot=r.angles();
    c.parent=r.int(); c.tex=r.signed();
    if (c.tex) { c.u=r.byte(); c.v=r.byte(); } else c.color=r.rgb();
  } else {
    const f=r.byte();
    c.parent=r.int(); c.pos=r.vec(); c.rot=r.angles(); c.hidden=!!(f&4);
    if (f&1) {
      c.size=r.vec(); c.offset=r.vec();
      if (f&2) { c.tex=f&16 ? r.signed() : 1; c.u=r.int(); c.v=r.int(); }
      else c.color=r.rgb();
      if (f&32) c.inflate=r.short()/682;
    }
    if (f&8) c.meshScale=r.vec();
    if (f&64) c.scale=r.vec();
  }
  return c;
}
function effect(r, nodes) {
  const type=r.byte();
  if (type>6) return;
  const c=nodes[r.int()];
  if (!c) return;
  switch (type) {
    case 0: c.glow=true; break;
    case 1: c.inflate=r.short()/682; c.meshScale=r.fixed(); break;
    case 2: c.hidden=true; break;
    case 3: c.color=r.rgb(); break;
    case 4: c.single=true; break;
    case 5: {
      c.faces={};
      const mask=r.byte();
      directions.forEach((key,i)=>{
        if (mask & (1<<i)) c.faces[key]={sx:r.int(),sy:r.int(),ex:r.int(),ey:r.int(),rot:r.byte()*90};
      });
      break;
    }
    case 6: c.u=r.int(); c.v=r.int(); break;
  }
}
function model(bytes) {
  const file=checked(bytes);
  file.block(); file.block(); // name and description
  const data=file.block(), local=file.block();
  const roots=parts.map((_,part)=>({part, id:part, show:true, children:[]}));
  const nodes=[...roots], effects=[], extras=[];
  const out={roots,clips:[], width:64, height:64};
  let hasModel=false;
  function texture(r) {
    out.width=r.short(); out.height=r.short(); out.png=r.block(); hasModel=true;
  }
  function cubes(r,legacy) {
    const n=r.int();
    check(n>=0 && n<=maxNodes && !nodes[10], 'Quantidade de cubos CPM inválida');
    for (let i=0;i<n;i++) nodes[i+10]={...cube(r,legacy),id:i+10};
    hasModel=true;
  }
  function blocks(r, depth=0) {
    check(depth<4);
    while (r.remaining) {
      const t=r.byte(), b=new Reader(r.block());
      if (!t) return;
      switch (t) {
        case 1: {
          const mask=b.byte();
          roots.forEach((c,i)=>c.show=!!(mask & (1<<i))); break;
        }
        case 3: cubes(b,true); blocks(b,depth+1); break;
        case 4: case 6: case 20: {
          check(depth===0 && local.length, 'Modelo externo sem dados locais. Exporte uma cópia completa no CPM.');
          const payload=checked(local);
          if (t===6) texture(payload);
          else { if (t===4) cubes(payload,true); blocks(payload,depth+1); }
          break;
        }
        case 5: texture(b); break;
        case 7: {
          const c=nodes[b.int()];
          if (c) { c.pos=b.fixed(); c.rot=b.angles(); }
          break;
        }
        case 8: effects.push(b); break;
        case 9: throw Error('Modelo vinculado a UUID. Use um projeto ou exportação sem essa restrição.');
        case 10: case 23:
          try { out.clips.push(...binaryClips(b,t)); }
          catch(err) { out.partial=true; console.warn('CPM: animation block skipped',err); }
          break;
        case 11: out.slim=b.byte()===0; break;
        case 14: extras.push({id:b.int(),part:b.byte()}); break;
        case 17: if (b.byte()===0) texture(b); break;
        case 21: cubes(b,false); break;
        case 22: {
          const flags=b.byte(), part=b.byte();
          if ((flags&4)||part>=6) break;
          const info={part,show:!(flags&1)};
          if (flags&8) { info.pos=b.vec(); info.rot=b.angles(); }
          if (flags&2) extras.push({...info,id:b.int()});
          else Object.assign(roots[part], info);
          break;
        }
        // Equipment, tags and editor metadata aren't base geometry.
      }
    }
  }
  blocks(checked(data));
  check(hasModel, 'Modelo sem geometria local compatível');
  for (const r of effects) effect(r,nodes);
  for (const c of nodes.slice(10)) {
    if (c.parent===6) continue;
    check(nodes[c.parent] && c.parent>=0);
    nodes[c.parent].children.push(c);
  }
  for (const {id,part,show} of extras) {
    const c=nodes[id];
    if (c && c.parent===6 && part<6) roots.push({part,id,show:show ?? !c.hidden,pos:c.pos,rot:c.rot,children:c.children});
  }
  return out;
}
export function parseCPM(bytes, unzipSync) {
  check(bytes.length<=12e6, 'Limite de 12 MB por arquivo CPM');
  const m=bytes[0]===0x53 ? model(bytes) : project(bytes,unzipSync);
  check([m.width,m.height].every(n=>Number.isInteger(n) && n>0 && n<=32768),'Tamanho de textura inválido');
  return bindClips(m);
}
