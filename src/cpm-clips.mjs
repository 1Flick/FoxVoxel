// Native animation streams. Each track owns up to 13 independent, sparse channels:
// translation, rotation (radians), tint, local scale, visibility.
const known={1:'standing',12:'global',49:'speaking',65:'head_rotation_yaw',66:'head_rotation_pitch'};
const utf=r=>new TextDecoder().decode(r.block());
const triplet=(v,d=0)=>['x','y','z'].map(k=>Number.isFinite(v?.[k])?v[k]:d);
const interp=['poly_loop','poly_single','linear_loop','linear_single','no_interpolate','trig_loop','trig_single'];
function limit(n,max=32768){ if(!Number.isInteger(n)||n<0||n>max)throw Error('Limite de animação CPM');return n; }
function flags(r,n) {
  const bytes=r.take(Math.ceil(n/8));return Array.from({length:n},(_,i)=>!!(bytes[i>>3]&(1<<(i%8))));
}
function newClip(info) {return {duration:1000,priority:0,tracks:[],...info};}
function track(id){return {id:String(id),channels:[]};}
function named(name){return String(name||'').replace(/^\$(layer|value)\$/i,'');}
export function jsonCPM(bytes){
  // storeID is a Java long, not a JS number.
  return JSON.parse(new TextDecoder().decode(bytes).replace(/("storeID"\s*:\s*)(-?\d+)/g,'$1"$2"'));
}
export function projectClips(files){
  const clips=[];let total=0;
  for(const [key,bytes] of Object.entries(files)){
    if(!/^animations\/[vcg]_[^/]+\.json$/i.test(key))continue;
    const a=jsonCPM(bytes);
    const pose=Object.values(known).find(p=>key.startsWith('animations/v_'+p+'_')||key==='animations/v_'+p+'.json');
    const clip=newClip({pose,group:a.group,slider:/^\$value\$/i.test(a.name),frames:a.frames.length,name:named(a.name),duration:a.duration||1000,priority:a.priority||0,add:!!a.additive,
      step:a.interpolator==='no_interpolate',kind:a.interpolator,layerDefault:a.layerDefault||0});
    const refs=new Map(),n=limit(a.frames.length);
    a.frames.forEach(({components},i)=>{
      for(const item of components||[]){
        if(item.storeID==null)continue;
        let t=refs.get(item.storeID);
        if(!t){t=track(item.storeID);refs.set(item.storeID,t);total+=n;limit(total,500000);}
        const rgb=parseInt(item.color,16);
        const row=[...triplet(item.pos),...triplet(item.rotation).map(v=>v*Math.PI/180),
          rgb>>16&255,rgb>>8&255,rgb&255,...triplet(item.scale,1),item.show];
        row.forEach((v,k)=>{if(v!=null)(t.channels[k]??=Array(n))[i]=v;});
      }
    });
    clip.tracks=[...refs.values()]; clips.push(clip);
  }
  return clips;
}
function legacy(r){
  const clips=new Map();
  while(r.remaining){
    const type=r.byte(); if(!type)break;
    const b=new r.constructor(r.block());
    if(type===1||type===2){
      const p=type===1?b.byte():null,id=b.byte(),name=type===2?utf(b):'',f=b.byte();
      clips.set(id,newClip({pose:known[p],slider:/^\$value\$/i.test(name),name:named(p===0?utf(b):name)||known[p]||('Pose '+p),add:!!(f&1)}));
      continue;
    }
    if(!b.remaining)continue;
    const c=clips.get(b.byte());if(!c)continue;
    if(type===7){
      const count=b.byte();c.frames=b.byte();c.duration=b.short()&65535;
      c.tracks=Array.from({length:count},()=>track(b.int()));
    }else if(type===10)c.priority=b.signed();
    else if(type===11){c.kind=interp[b.byte()];c.step=c.kind==='no_interpolate';}
    else if(type===13)c.layerDefault=b.byte()/255;
    else if(type===16)c.group=utf(b);
    else if([3,4,5,6,12].includes(type)){
      const t=c.tracks[b.byte()];if(!t)continue;
      if(type===5){t.channels[12]=flags(b,c.frames);continue;}
      const offset={3:3,4:0,6:6,12:9}[type];
      for(let j=0;j<c.frames;j++){
        const xyz=type===3?b.angles():type===6?[b.byte(),b.byte(),b.byte()]:b.fixed();
        xyz.forEach((v,k)=>(t.channels[offset+k]??=[]).push(v));
      }
    }
  }
  return [...clips.values()];
}
function modern(r){
  const triggers=[],clips=[],buttons=[];let c,t,channels,total=0;
  while(r.remaining){
    const type=r.byte();if(!type)break;
    const b=new r.constructor(r.block());
    if(type===2){t={};triggers.push(t);}
    if(type===3){const p=b.byte();t.pose=known[p];t.name=t.pose||('Pose '+p);}
    if(type===4||type===5){
      const kind=b.byte();b.byte();t.param=type===5?b.int():kind===2?1:0;t.value=b.byte();
    }
    if(type===11){
      const k=b.byte();if(k>3)continue;
      const name=utf(b);b.byte();
      const param=k<2?k:b.int(),value=b.byte();
      buttons.push({slider:k===3,name,param,value:k===3?null:value});
    }
    if(type===1){
      c=newClip({trigger:b.int(),priority:b.int(true),duration:b.int()});clips.push(c);channels=[];
    }
    if(type===9){
      const n=limit(b.int(),8192),width=b.int(),add=!!(b.byte()&1);
      if(width!==12)throw Error('Canais de animação desconhecidos');
      for(let i=0;i<n;i++){
        const tr=track(b.int());tr.add=add;c.tracks.push(tr);
        for(let k=0;k<13;k++)channels.push([tr,k]);
      }
    }
    if(type===7||type===8){
      const kind=type===7?interp[b.byte()]:'no_interpolate',n=limit(b.int()),m=limit(b.int());
      total+=m*n;limit(total,3000000);
      for(let i=0;i<m;i++){
        const [tr,k]=channels[b.int()];
        const arr=type===8?flags(b,n):Array.from({length:n},()=>b.int(true)/682);
        arr.kind=kind;tr.channels[k]=arr;
      }
    }
  }
  return clips.map((clip,i)=>{
    const t=triggers[clip.trigger]||{};
    const button=buttons.find(x=>x.param===t.param&&(x.value==null||x.value===t.value));
    return {...clip,slider:button?.slider,pose:t.pose,name:t.name||button?.name||('CPM '+(i+1))};
  });
}
export function binaryClips(r,type){return type===10?legacy(r):modern(r);}
export function bindClips(m){
  const nodes=new Map();
  function walk(c,part,depth){
    if(depth>100||nodes.size>10000)throw Error('Hierarquia CPM inválida');
    c.partIndex=part;
    if(c.id!=null)nodes.set(String(c.id),c);
    c.children.forEach(x=>walk(x,part,depth+1));
  }
  m.roots.forEach(c=>walk(c,c.part,0));
  m.clips=(m.clips||[]).map((clip,i)=>{
    clip.id=String(i);clip.name=clip.name||clip.pose||('CPM '+i);
    clip.tracks=clip.tracks.filter(tr=>{
      tr.node=nodes.get(tr.id);if(!tr.node||!tr.channels.some(a=>a?.length))return false;
      if(tr.node.part!=null&&tr.channels[12]?.some(Boolean))tr.node.showAnimated=true;
      tr.node.animated=true;return true;
    });
    return clip;
  }).filter(c=>c.tracks.length).sort((a,b)=>a.priority-b.priority);
  return m;
}
