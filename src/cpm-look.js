// Independent, non-destructive layers in the head's 8 x 8 coordinate space.
export const looks={
  eyes:{native:'Original',neko:'Olho 1',dragon:'Olho 2',frieren:'Olho 3',isaac:'Olho 4',sun:'Olho 5',star:'Olho 6'},
  mouth:{native:'Original',cat:'Boca 1',smile:'Boca 2',line:'Boca 3',fang:'Boca 4',tiny:'Boca 5',round:'Boca 6',grin:'Boca 7'}
};
export const mouthFrames=['closed','half','open'];
export const mouthWidth=14;
const palette={neko:'#b26a20',dragon:'#8e1725',frieren:'#287a80',isaac:'#d6ba62',sun:'#ed9f17',star:'#211d28'};
export function defaults(part){
  const shared={on:true,style:'native',x:0,y:0,w:1,h:1,cover:part==='eyes'};
  return part==='eyes'?{...shared,front:true,patchSockets:true,background:true,follow:true,gap:0,hue:0,color:'',split:false,second:'#7ea7ff'}:shared;
}
export function faceOptions(p){
  const look=p.look??={eyes:defaults('eyes'),mouth:defaults('mouth'),skin:''};
  const e=look.eyes;
  if(e.style!=='custom'&&!Object.hasOwn(looks.eyes,e.style))e.style='native';
  e.follow??=true;e.background??=true;e.front??=true;e.patchSockets??=true;
  if(e.style==='custom'&&!e.art)e.art=copyEye('star');
  const m=look.mouth;
  if(m.style==='custom'&&!m.art)m.art=copyMouth('cat');
  return look;
}
export function tint(color,angle){
  const r=parseInt(color.slice(1,3),16),g=parseInt(color.slice(3,5),16),b=parseInt(color.slice(5,7),16);
  const hi=Math.max(r,g,b),lo=Math.min(r,g,b),d=hi-lo;
  if(!d)return color;
  const h=((hi===r?(g-b)/d:hi===g?2+(b-r)/d:4+(r-g)/d)+angle/60+12)%6;
  return '#'+[0,4,2].map(k=>{
    const t=(k+h)%6;
    return Math.round(lo+d*Math.max(0,Math.min(1,Math.max(2-t,t-4)))).toString(16).padStart(2,'0');
  }).join('');
}
export function pigment(o,side){
  return (side>0&&o.split?o.second:o.color)||palette[o.style]||'#9951bb';
}
const rect=(ctx,c,x,y,w,h)=>{ctx.fillStyle=c;ctx.fillRect(x,y,w,h);};
// Composite an entire layer in one blit: drawing adjoining fractional rectangles
// directly on the scaled head canvas leaves hairline gaps between cells.
const tiles=new WeakMap();
function sprite(ctx,pixels,hue=0){
  const width=pixels.length/8;
  const key=hue+':'+pixels.join(',');
  let tile=tiles.get(pixels);
  if(!tile){
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=8;
    tile={canvas,brush:canvas.getContext('2d')};tiles.set(pixels,tile);
  }
  if(tile.key!==key){
    tile.brush.clearRect(0,0,width,8);
    pixels.forEach((color,i)=>{
      if(color)rect(tile.brush,hue?tint(color,hue):color,i%width,Math.floor(i/width),1,1);
    });
    tile.key=key;
  }
  ctx.drawImage(tile.canvas,0,0);
}
function backing(ctx,o){
  const style=o.style;
  if(style==='custom')return sprite(ctx,o.art.back);
  const top=style==='isaac'?2:0;
  rect(ctx,style==='dragon'?'#ffd62b':style==='star'?'#191420':'#fff3ed',0,top,8,8-top);
  if(!['dragon','star','isaac'].includes(style)){
    rect(ctx,'#231622',0,0,8,1);rect(ctx,'#231622',0,1,1,2);
  }
}
function iris(ctx,o,side){
  const style=o.style;
  if(style==='custom')return sprite(ctx,o.art.iris,o.hue);
  const base=tint(pigment(o,side),o.hue);
  if(style==='star'){
    for(let i=-3;i<=3;i++)rect(ctx,'#fff9ed',4-Math.floor((3-Math.abs(i))/2),4+i,1+2*Math.floor((3-Math.abs(i))/2),1);
    rect(ctx,base,4,4,1,1);return;
  }
  const cat=style==='neko',gold=style==='dragon',top=style==='isaac'?2:gold?0:1;
  const x=style==='sun'?1:cat?3:4,w=style==='sun'?6:cat?5:4;
  rect(ctx,base,x,top,w,8-top);
  ctx.globalAlpha=.5;rect(ctx,'#140d1b',x,top,w,gold?7:4-top);ctx.globalAlpha=1;
  if(gold||cat)rect(ctx,'#230e1b99',x+2,2,2,5);
  if(style==='sun')rect(ctx,'#fff2d5',3,2,2,5);
  else if(style!=='frieren')rect(ctx,'#fff7ee',x,top+1,2,1);
}
function blink(ctx,o){
  if(o.style==='custom')return sprite(ctx,o.art.blink);
  rect(ctx,'#231622',0,4,8,1);rect(ctx,'#231622',0,3,1,1);
}
function raster(width,draw){
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=8;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});draw(ctx);
  const p=ctx.getImageData(0,0,width,8).data;
  return Array.from({length:width*8},(_,i)=>{
    const j=4*i;
    return p[j+3]?'#'+((1<<24)+(p[j]<<16)+(p[j+1]<<8)+p[j+2]).toString(16).slice(1):'';
  });
}
export function copyEye(style){
  const o={...defaults('eyes'),style};
  const read=draw=>style==='blank'?Array(64).fill(''):raster(8,ctx=>draw(ctx,o,-1));
  return {back:read(backing),iris:read(iris),blink:read(blink)};
}
export function copyMouth(style){
  // A spare column on either side preserves wide smiles and teeth.
  return Object.fromEntries(mouthFrames.map((name,i)=>[name,raster(mouthWidth,ctx=>{
    if(style==='blank')return;
    ctx.translate(1,0);mouth(ctx,style,i/2,0);
  })]));
}
function drawMouth(ctx,style,art,level,open,smile){
  if(style!=='custom')return mouth(ctx,style,open,smile);
  ctx.save();ctx.translate(-1,0);sprite(ctx,art[mouthFrames[level]||'closed']);ctx.restore();
}
function eye(ctx,o,side,gx,gy,lid){
  const dx=-side*Math.round(gx*2),dy=Math.round(-gy*2);
  // Move the entire sprite before clipping. The original skin mask stays at rest.
  ctx.save();
  if(o.follow)ctx.translate(dx,dy);
  if(lid>.60)blink(ctx,o);
  else{
    if(o.background)backing(ctx,o);
    ctx.save();
    if(!o.follow){
      ctx.beginPath();ctx.rect(0,0,8,8);ctx.clip();ctx.translate(dx,dy);
    }
    iris(ctx,o,side);ctx.restore();
    if(lid>.25)rect(ctx,'#231622',0,0,8,Math.round(lid*5));
  }
  ctx.restore();
}
function mouth(ctx,style,open,smile){
  const ink='#2c1220',h=Math.round(open*6);
  const cat=style==='cat',small=style==='tiny',round=style==='round';
  const width=small?4:round?6:12,x=6-width/2;
  if(style==='grin'){
    const y=3-Math.floor(h/3);
    rect(ctx,ink,0,y,12,3+Math.floor(h/2));
    for(let i=1;i<12;i+=2)rect(ctx,'#fff6ec',i,y,1,2);
    rect(ctx,ink,-1,y-1,1,2);rect(ctx,ink,12,y-1,1,2);return;
  }
  if(!h){
    rect(ctx,ink,x+1,4,width-2,1);
    if(cat)rect(ctx,ink,5,3,2,1);
    const edge=style==='line'||round?4:3;
    rect(ctx,ink,x,edge,1,1);rect(ctx,ink,x+width-1,edge,1,1);
    if(style==='fang')for(const i of [2,8])rect(ctx,'#fffbeb',i,5,2,1);
    return;
  }
  const y=4-Math.ceil(h/2);
  rect(ctx,ink,x+1,y,width-2,h+1);rect(ctx,ink,x,y+1,width,Math.max(1,h-1));
  if(cat||smile>.35){rect(ctx,ink,x-1,y,1,1);rect(ctx,ink,x+width,y,1,1);}
  if(h>2)rect(ctx,'#ed8396',x+1,y+h-1,width-2,1);
  if(style==='fang')for(const i of [2,8])rect(ctx,'#fff5e3',i,y,2,Math.min(2,h));
}
export function thumbnail(part,style,art,level=0){
  const el=document.createElement('canvas');el.width=40;el.height=18;
  const ctx=el.getContext('2d');ctx.imageSmoothingEnabled=false;
  if(part==='eyes')for(const side of [-1,1]){
    ctx.save();ctx.translate(side<0?1:39,1);ctx.scale(-side*2,2);
    eye(ctx,{...defaults(part),style,art,split:style==='isaac'},side,0,0,0);ctx.restore();
  }else{
    for(let y=0;y<18;y+=4)for(let x=0;x<40;x+=4)rect(ctx,(x+y)%8?'#c4c4c4':'#e2e2e2',x,y,4,4);
    ctx.translate(8,1);ctx.scale(2,2);drawMouth(ctx,style,art,level,style==='round' ? .8 : 0,0);
  }
  return el;
}
export function paintLook(face,look,c,input,model,noMouth){
  const skin=c.surface?.tone;
  const {eyes:e,mouth:m}=look,eyes=e.on&&e.style!=='native',lips=m.on&&m.style!=='native'&&!noMouth;
  face.mesh.visible=eyes||lips;
  if(!face.mesh.visible)return;
  face.mesh.material=model.shading==='unlit'?face.unlit:face.lit;
  face.lit.roughness=model.roughness;
  const {gx,gy,left,right,open,smile}=input;
  const state=eyes?[gx,gy,left,right]:[];
  // Use the same held 0/1/2 level as the mic/face meter and OBS. No second threshold or delay.
  if(lips){if(m.style==='custom')state.push(input.level);else state.push(open,smile);}
  const key='style:'+JSON.stringify(look)+state.map(v=>Math.round(v*24)).join()+skin+c.name;
  if(face.key===key)return;
  face.key=key;
  const ctx=face.ctx,unit=face.canvas.width/8;
  ctx.clearRect(0,0,face.canvas.width,face.canvas.height);
  ctx.save();ctx.scale(unit,unit);ctx.imageSmoothingEnabled=false;
  const fill=look.skin||skin||'#ca9076';
  // The Dragon skin has a two-row opening one pixel above its cheeks.
  const dragon=/nikodragon/i.test(c.name);
  const centerY=dragon?5:/flkneko/i.test(c.name)?5.75:6;
  if(eyes)for(const side of [-1,1]){
    const x=4+side*(2+e.gap)+e.x,y=centerY+e.y;
    if(e.cover)rect(ctx,fill,3+side*2,centerY-1,2,2);
    ctx.save();ctx.translate(x+side*e.w,y-e.h);ctx.scale(-side*e.w/4,e.h/4);
    eye(ctx,e,side,gx,gy,side>0?left:right);ctx.restore();
  }
  if(lips){
    const x=4+m.x,y=7.08+m.y;
    if(m.cover)rect(ctx,fill,2.25,6.5,3.5,1.125);
    ctx.save();ctx.translate(x,y);ctx.scale(.22*m.w,.16*m.h);ctx.translate(-6,-4);
    drawMouth(ctx,m.style,m.art,input.level,open,smile);ctx.restore();
  }
  ctx.restore();face.texture.needsUpdate=true;
}
