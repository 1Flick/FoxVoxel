import {copyEye,copyMouth,looks,thumbnail,mouthFrames,mouthWidth} from './cpm-look.js';

const sessions=new WeakMap();
const palette=['#1b1324','#443053','#695789','#f9f2ea','#fdbfa4','#ed717f',
  '#a34864','#f29a41','#ffda67','#92d569','#35bbab','#5ca3ed'];
const eyeLayers={iris:'Pupila',back:'Fundo',blink:'Piscada'};
function node(parent,tag,cls,text){
  const el=document.createElement(tag);
  el.className=cls||'';el.textContent=text||'';parent.append(el);return el;
}
function button(parent,text,fn){
  const b=node(parent,'button','',text);b.type='button';b.onclick=fn;return b;
}
export function painter(parent,o,save,slot,preview,part){
  const lips=part==='mouth',width=lips?mouthWidth:8,count=width*8;
  const layers=lips?{closed:'Fechada',half:'Meio aberta',open:'Aberta'}:eyeLayers;
  const copy=lips?copyMouth:copyEye;
  if(!sessions.has(o))sessions.set(o,{layer:lips?'closed':'iris',color:lips?'#ed717f':'#35bbab',tool:'Pincel',past:[],future:[]});
  const state=sessions.get(o);
  const box=node(parent,'section','painter'),tabs=node(box,'div','brush-tabs');
  const tools={},buttons={};
  if(lips)box.classList.add('mouth-painter');
  for(const [k,label] of Object.entries(layers)){
    const b=buttons[k]=button(tabs,label,()=>{
      state.layer=k;refresh();
      if(lips)preview(k);else if(k==='blink')preview('blink');
    });
    b.dataset.layer=k;
  }
  const work=node(box,'div','paint-area');
  const grid=node(work,'canvas','pixel-grid');
  grid.id=lips?'mouth-grid':'eye-grid';grid.width=width*24;grid.height=192;grid.tabIndex=0;
  grid.setAttribute('aria-label',(lips?'Desenhe a boca.':'Desenhe o olho.')+' Setas movem, espaço pinta, Delete apaga.');
  const ctx=grid.getContext('2d');
  const side=node(work,'div','paint-tools');
  const swatch=node(side,'label','ink');
  const color=node(swatch,'input');color.type='color';color.id='brush-color';
  const hex=node(swatch,'span');
  const chips=node(side,'div','chips');
  const pick=v=>{state.color=v;state.tool='Pincel';refresh();};
  color.oninput=()=>pick(color.value);
  for(const value of palette){
    const c=button(chips,'',()=>pick(value));c.style.backgroundColor=value;c.title=value;c.setAttribute('aria-label',value);
  }
  const bar=node(side,'div','brush-bar');
  for(const name of ['Pincel','Apagar','Balde','Limpar']){
    const b=button(bar,name,()=>{
      if(name==='Limpar'){snapshot();o.art[state.layer].fill('');commit();}
      else{state.tool=name;refresh();}
    });
    b.dataset.tool=name;tools[name]=b;
  }
  tools.Limpar.title=lips?'Limpar só esta abertura':'Limpar só a camada selecionada';
  const history=node(side,'div','history');
  const undo=button(history,'Desfazer',()=>restore(state.past,state.future));
  const redo=button(history,'Refazer',()=>restore(state.future,state.past));
  const row=node(box,'div','base-row');
  const base=node(row,'select');base.setAttribute('aria-label','Modelo para copiar');
  node(base,'option','','Copiar modelo…').value='';
  node(base,'option','','Em branco').value='blank';
  for(const [id,title] of Object.entries(looks[part])){
    if(id!=='native')node(base,'option','',title).value=id;
  }
  base.onchange=()=>{
    if(base.value){snapshot();o.art=copy(base.value);commit();base.value='';base.blur();}
  };
  button(row,lips?'Testar fala':'Testar olhar',()=>preview());
  node(box,'small','',lips?'A prévia dura 1,5 s. Depois, a fala controla a boca.':'O desenho é espelhado e salvo neste modelo.');
  let cursor=null,stroke=null;
  function snapshot(){
    state.past.push({art:structuredClone(o.art),layer:state.layer});if(state.past.length>32)state.past.shift();
    state.future.length=0;
  }
  function restore(src,dst){
    if(!src.length)return;
    dst.push({art:o.art,layer:state.layer});
    const prev=src.pop();o.art=prev.art;state.layer=prev.layer;commit();
  }
  function commit(){
    refresh();save();
    if(lips)preview(state.layer);
    slot.querySelector('canvas')?.replaceWith(thumbnail(part,'custom',o.art));
  }
  function refresh(){
    for(const [k,b] of Object.entries(buttons)){
      b.setAttribute('aria-pressed',String(k===state.layer));
      if(lips)b.replaceChildren(thumbnail(part,'custom',o.art,mouthFrames.indexOf(k)),layers[k]);
    }
    for(const [k,b] of Object.entries(tools))b.setAttribute('aria-pressed',String(k===state.tool));
    color.value=state.color;hex.textContent=state.color.toUpperCase();
    undo.disabled=!state.past.length;redo.disabled=!state.future.length;
    draw();
  }
  function draw(){
    for(let i=0;i<count;i++){
      const x=i%width,y=Math.floor(i/width);
      ctx.fillStyle=(x+y)%2?'#9e9e9e':'#c6c6c6';
      ctx.fillRect(x*24,y*24,24,24);
      if(state.layer==='iris'&&o.art.back[i]){
        ctx.fillStyle=o.art.back[i];ctx.fillRect(x*24,y*24,24,24);
      }
      const v=o.art[state.layer][i];
      if(v){ctx.fillStyle=v;ctx.fillRect(x*24,y*24,24,24);}
      ctx.strokeStyle='rgba(0,0,0,.22)';ctx.strokeRect(x*24+.5,y*24+.5,23,23);
      if(i===cursor){
        ctx.strokeStyle='#111';ctx.strokeRect(x*24+1.5,y*24+1.5,21,21);
        ctx.strokeStyle='#fff';ctx.strokeRect(x*24+.5,y*24+.5,23,23);
      }
    }
  }
  function flood(i){
    const a=o.art[state.layer],old=a[i],pending=[i];
    if(old===state.color)return;
    while(pending.length){
      const n=pending.pop();if(a[n]!==old)continue;
      a[n]=state.color;
      if(n%width)pending.push(n-1);if(n%width<width-1)pending.push(n+1);
      if(n>=width)pending.push(n-width);if(n<count-width)pending.push(n+width);
    }
  }
  function at(event){
    const r=grid.getBoundingClientRect();
    const x=Math.floor(width*(event.clientX-r.left)/r.width),y=Math.floor(8*(event.clientY-r.top)/r.height);
    return x>=0&&x<width&&y>=0&&y<8?x+width*y:null;
  }
  function line(i){
    const last=stroke.last??i,x=last%width,y=Math.floor(last/width),dx=i%width-x,dy=Math.floor(i/width)-y;
    const n=Math.max(1,Math.abs(dx),Math.abs(dy));
    for(let k=1;k<=n;k++){
      o.art[state.layer][Math.round(x+dx*k/n)+width*Math.round(y+dy*k/n)]=stroke.ink;
    }
    stroke.last=i;commit();
  }
  grid.oncontextmenu=e=>e.preventDefault();
  grid.onpointerdown=e=>{
    if(stroke||!e.isPrimary)return;
    const i=at(e);if(i===null)return;
    e.preventDefault();cursor=i;
    const tool=e.button===2?'Apagar':state.tool;
    snapshot();
    if(tool==='Balde'){flood(i);commit();return;}
    grid.setPointerCapture(e.pointerId);
    stroke={pointer:e.pointerId,ink:tool==='Apagar'?'':state.color};line(i);
  };
  grid.onpointermove=e=>{
    if(stroke&&stroke.pointer!==e.pointerId)return;
    cursor=at(e);
    if(stroke&&cursor!==null&&stroke.last!==cursor)line(cursor);else draw();
  };
  grid.onpointerleave=()=>{cursor=null;draw();};
  grid.onlostpointercapture=grid.onpointercancel=grid.onpointerup=()=>{stroke=null;};
  grid.onfocus=()=>{cursor??=0;draw();};
  grid.onblur=()=>{cursor=null;draw();};
  grid.onkeydown=e=>{
    const d={ArrowRight:1,ArrowLeft:-1,ArrowDown:width,ArrowUp:-width}[e.key];
    cursor??=0;
    if(d)cursor=Math.min(count-1,Math.max(0,cursor+d));
    else if([' ','Enter','Delete'].includes(e.key)){
      snapshot();
      if(state.tool==='Balde'&&e.key!=='Delete')flood(cursor);
      else o.art[state.layer][cursor]=e.key==='Delete'||state.tool==='Apagar'?'':state.color;
      commit();
    }else return;
    e.preventDefault();draw();
  };
  refresh();
}
