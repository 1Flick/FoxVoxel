import {tint} from './cpm-look.js';
import * as T from 'three';

// Only the front quad gets this small dynamic texture. Other cubes, the hat,
// and the original atlas stay untouched even if they share UV coordinates.
export function surface(image,uv){
  const side=128, canvas=()=>Object.assign(document.createElement('canvas'),{width:side,height:side});
  const source=canvas(),raw=source.getContext('2d',{willReadFrequently:true});
  raw.imageSmoothingEnabled=false;
  const [sx,sy,w,h]=uv;
  raw.drawImage(image,sx*image.width,sy*image.height,w*image.width,h*image.height,0,0,side,side);
  const buf=canvas(),ctx=buf.getContext('2d');
  ctx.imageSmoothingEnabled=false;
  const tex=new T.CanvasTexture(buf);
  tex.magFilter=tex.minFilter=T.NearestFilter;tex.generateMipmaps=false;tex.flipY=false;
  tex.colorSpace=T.SRGBColorSpace;
  const pixels=raw.getImageData(0,0,side,side).data;
  function sample(x,y){
    const i=4*(Math.min(127,Math.max(0,y|0))*128+Math.min(127,Math.max(0,x|0)));
    return pixels[i+3]<80?null:[pixels[i],pixels[i+1],pixels[i+2]];
  }
  const css=rgb=>'rgb('+rgb.join(',')+')';
  const skin=sample(64,116)||sample(64,84)||sample(64,72)||[194,141,118];
  const bright=skin.reduce((a,b)=>a+b,0)>300;
  let last;
  // Through-holes used by native moving eyes. Fill only paired transparent
  // areas on the original face quad, never the moving eye or the hair layer.
  const sockets=[];
  for(let y=48;y<120;y++)for(let x=8;x<56;x++){
    if(!sample(x,y)&&!sample(127-x,y))sockets.push([x,y]);
  }
  const hasSockets=sockets.length>=64&&sockets.length<=2048;
  const tile=canvas(),tmp=tile.getContext('2d',{willReadFrequently:true});
  tmp.imageSmoothingEnabled=false;
  function eye(sign,gx,gy,lid,s,o){
    const w=Math.round(s.eyeWidth*16),h=Math.round(s.eyeHeight*16);
    const x=Math.round(64+sign*s.eyeGap*16-w/2),y=Math.round(s.eyeY*16-h/2);
    if(x<0||y<0||x+w>128||y+h>128)return;
    const pw=Math.round(w*.5),px=sign<0?w-pw:0;
    const iris=sample(x+px+pw/2,y+h*.5);
    if(!iris)return;
    const closed=lid>.58,color=sign>0&&o?.split?o.second:o?.color,hue=o?.hue||0;
    const change=o&&(o.w!==1||o.h!==1||o.x||o.y||o.gap);
    if(!closed&&!gx&&!gy&&!change&&!color&&!hue)return;
    tmp.clearRect(0,0,w,h);tmp.fillStyle=css(skin);tmp.fillRect(0,0,w,h);
    if(closed){
      tmp.fillStyle=css(iris.map(n=>Math.round(n*.46)));
      tmp.fillRect(0,Math.floor(h*.54),w,Math.max(3,Math.round(h*.18)));
    }else{
      const dx=Math.round(gx*w*(gx*sign>0 ? .34 : .19)),dy=Math.round(-gy*h*.28);
      const strip=sign<0?x+Math.floor(w*.32):x+Math.floor(w*.68);
      tmp.drawImage(source,strip,y,1,h,0,0,w,h);
      tmp.drawImage(source,x+px,y,pw,h,px+dx,dy,pw,h);
      if(color||hue){
        const img=tmp.getImageData(px+dx,dy,pw,h),data=img.data;
        for(let i=0;i<data.length;i+=4){
          const r=data[i],g=data[i+1],b=data[i+2];
          if(Math.min(r,g,b)>212||!data[i+3])continue;
          const hex=color||'#'+((r<<16)+(g<<8)+b).toString(16).padStart(6,'0');
          const v=parseInt(tint(hex,hue).slice(1),16),f=color ? .35+.65*Math.max(r,g,b)/255 : 1;
          data[i]=(v>>16)*f;data[i+1]=(v>>8&255)*f;data[i+2]=(v&255)*f;
        }
        tmp.putImageData(img,px+dx,dy);
      }
    }
    if(change){ctx.fillStyle=css(skin);ctx.fillRect(x,y,w,h);}
    const W=w*(o?.w??1),H=h*(o?.h??1);
    ctx.drawImage(tile,0,0,w,h,Math.round(x+(w-W)/2+16*((o?.x||0)+sign*(o?.gap||0))),Math.round(y+(h-H)/2+16*(o?.y||0)),W,H);
  }
  function update(s,enabled,input){
    const quant=n=>Math.round(n*24)/24;
    const {left,right,eye:o,lip:b}=input,x=quant(input.gx),y=quant(input.gy),open=quant(input.open);
    const patch=hasSockets&&input.socketFill;
    const key=(enabled?[x,y,left>.58,right>.58,open,s.eyeY,s.eyeGap,s.eyeWidth,s.eyeHeight,s.mouthY,s.mouthWidth,JSON.stringify(o),JSON.stringify(b)].join(':'):'off')+'|'+(patch||'');
    if(last===key)return;
    last=key;
    ctx.clearRect(0,0,side,side);ctx.drawImage(source,0,0);
    if(patch){
      ctx.fillStyle=patch;
      for(const [i,j] of sockets){ctx.fillRect(i,j,1,1);ctx.fillRect(127-i,j,1,1);}
    }
    if(enabled){
      eye(-1,x,y,right,s,o);eye(1,x,y,left,s,o);
      if(open>.04){
        const mw=Math.max(10,Math.round(s.mouthWidth*16*b.w)),mh=Math.max(3,Math.round((2+open*11)*b.h));
        const mx=64+Math.round(16*b.x-mw/2),my=Math.min(128-mh,Math.round((s.mouthY+b.y)*16-mh/2));
        ctx.fillStyle=bright?'#381820':'#110d19';
        ctx.fillRect(mx,my+2,mw,mh-2);ctx.fillRect(mx+3,my,mw-6,mh);
        if(open>.48){ctx.fillStyle=bright?'#b85663':'#884358';ctx.fillRect(mx+5,my+mh-4,mw-10,4);}
      }
    }
    tex.needsUpdate=true;
  }
  update(null,false,{gx:0,gy:0,open:0});
  const tone='#'+skin.map(n=>n.toString(16).padStart(2,'0')).join('');
  const socketBottom=hasSockets?(sockets.at(-1)[1]+1)/side:null;
  return {tex,update,tone,hasSockets,socketBottom};
}
