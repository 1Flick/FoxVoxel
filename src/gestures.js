import {hotkey,isGlobalKey} from './poses.js';
import {painter} from './eye-painter.js';
import {profile} from './cpm-motion.js';
import {looks,copyEye,copyMouth,mouthFrames,thumbnail,defaults,faceOptions,pigment} from './cpm-look.js';

function el(parent,tag,cls,text){
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!=null)node.textContent=text;
  parent.append(node);return node;
}
function btn(parent,cls,text,fn,title){
  const node=el(parent,'button',cls,text);
  node.type='button';node.onclick=fn;
  if(title){node.title=title;node.setAttribute('aria-label',title);}
  return node;
}
const paths={
  tune:'M2 6h5m4 0h11M7 4h4v4H7zM2 17h12m4 0h4M14 15h4v4h-4z',
  face:'M3 3h18v18H3z M3 8h6V6h6v2h6M8 11v3m8-3v3M9 17h6',
  happy:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M8 10v1m8-1v1M8 14q4 5 8 0',
  sad:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M8 10v1m8-1v1M8 16q4-4 8 0',
  eye:'M2 8h4V5h12v3h4v8h-4v3H6v-3H2zM10 9h4v6h-4z',
  mouth:'M3 8h18v7h-4v3H7v-3H3zM3 11h18',
  layer:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  play:'M6 4l13 8-13 8Z',close:'M6 6l12 12M6 18L18 6',
  spark:'M3 9h18v11H3zM3 9l4-5h10l4 5M3 13h7m4 0h7M10 11h4v5h-4z',
  key:'M2 5h20v14H2zM6 10h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M8 14h8',
  hat:'M3 18h18M5 15h14l-2-9H7zM6 12h12',
  search:'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 15l6 6'
};
function icon(node,name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[name]);svg.append(path);node.prepend(svg);
}
function symbol(n){
  if(/sad|ang|annoy|trist/i.test(n))return 'sad';
  if(/happy|blush|feliz/i.test(n))return 'happy';
  if(/chap|hat|dress|cloth/i.test(n))return 'hat';
  if(/eye|blink|olho/i.test(n))return 'eye';
  if(/pose|running|walking/i.test(n))return 'play';
  return 'spark';
}
const titles={global:'Contínua',standing:'Em pé',speaking:'Fala',head_rotation_yaw:'Olhar horizontal',head_rotation_pitch:'Olhar vertical'};
const label=c=>Object.hasOwn(titles,c.name)?titles[c.name]:c.name.replace(/^\$(pre|post)\$p:(.+)$/,'$2 · $1');
const titlesByGroup=new Map([['Expressions','Expressões'],['Clothes','Roupas']]);
const group=c=>titlesByGroup.get(c.group)||c.group||
  (c.pose||/^Pose |\$(pre|post)\$/.test(c.name)?'Movimentos e canais':'Gestos e acessórios');
const normal=v=>v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const bindable=k=>/^(?:(?:Ctrl|Shift|Alt|Super)\+)*(?:[a-z0-9]|num\d|F(?:[1-9]|1\d|2[0-4]))$/i.test(k);
const displayKey=k=>k?(k.includes('+')?k.replace('Super+','Win+'):k.toUpperCase()):'';
export function gestureMenu(app){
  let model,p,tab='options',capture=null,query='',preview=0,blinkOnly=false,previewLevel=-1;
  const live=new Map(),cards=new Map(),tabs=new Map();
  const open=btn(document.querySelector('#topbar'),'','Menu',()=>{const go=panel.hidden||tab!=='options';tab='options';show(go);},'Menu do VTuber');
  open.id='gest-open';icon(open,'spark');
  const panel=el(document.body,'aside','hud');panel.id='gest-panel';panel.hidden=true;
  panel.setAttribute('aria-label','FoxVoxel');
  const head=el(panel,'header'),logo=el(head,'img','gem');logo.src='/src/FoxVoxel.png';logo.alt='';
  const title=el(head,'div','gest-title');el(title,'strong','','FoxVoxel');const name=el(title,'small');
  icon(btn(head,'close','',()=>show(false),'Fechar (Esc)'),'close');
  const nav=el(panel,'nav');
  for(const [id,t,sym] of [['gestures','Gestos','layer'],['eyes','Olhos','eye'],['mouth','Boca','mouth'],['options','Opções','tune']]){
    const b=btn(nav,'',t,()=>{tab=id;render();});b.dataset.tab=id;icon(b,sym);tabs.set(id,b);
  }
  const body=el(panel,'div','gest-body'),general=el(panel,'div','settings-body'),foot=el(panel,'footer');
  const updateParts=app.updateParts=trackingControls(general,app);
  general.append(app.gui.domElement);
  const note=el(foot,'span');note.setAttribute('aria-live','polite');
  const deck=el(foot,'select');deck.id='gesture-deck';deck.hidden=true;
  deck.setAttribute('aria-label','Atalho do Stream Deck');
  el(deck,'option','','Stream Deck').value='';
  for(let n=13;n<=24;n++)el(deck,'option','','F'+n).value='F'+n;
  deck.onchange=()=>{const k=deck.value;deck.value='';deck.blur();if(k)assign(k);};
  let registrations=[];
  function setCapture(id){
    if(capture===id)return;
    const wasEditing=capture!==null;
    capture=id;
    if(app.globalKeys&&wasEditing!==(id!==null))app.link?.send({type:'hotkeys',paused:id!==null});
  }
  const stop=btn(foot,'stop','Parar tudo',()=>{
    live.clear();setCapture(null);
    if(p.extra!=='off'){p.extra='off';syncGui();app.save();}
    status();
  });
  function syncGui(){
    for(const ctrl of app.gui.controllersRecursive())if(['extra','enabled','cpmFace','winks','detectBlinks'].includes(ctrl.property))ctrl.updateDisplay();
  }
  function show(on){
    panel.hidden=!on;setCapture(null);preview=0;
    document.body.classList.toggle('gest-open',on);open.setAttribute('aria-expanded',String(on));
    if(on){if(document.body.classList.contains('hide-ui'))app.toggleUi();render();}
    else open.focus({preventScroll:true});
  }
  function refresh(){
    if(model!==app.cpm){
      live.clear();query='';setCapture(null);preview=0;
      if(!app.cpm){body.replaceChildren();cards.clear();}
    }
    model=app.cpm;
    if(model){
      p=profile(model,app.settings);
      p.keys??={};p.values??={};p.playback??={};faceOptions(p);
    }else {p=null;tab='options';}
    nav.hidden=!model;
    app.refreshSearch?.();
    if(!panel.hidden)render();
  }
  function status(message){
    if(!p||tab!=='gestures'||panel.hidden)return;
    for(const [id,{card,key}] of cards){
      const active=live.has(id)||p.extra===id;
      card.classList.toggle('active',active);
      card.firstChild.setAttribute('aria-pressed',String(active));
      key.classList.toggle('capture',capture===id);
      const saved=p.keys[id], global=isGlobalKey(saved);
      const ready=global&&registrations.some(m=>matches(m,id));
      key.textContent=capture===id?'…':displayKey(saved);
      key.classList.toggle('wide',key.textContent.length>3);
      key.classList.toggle('global',!!ready);
      key.classList.toggle('pending',global&&!ready&&capture===null);
      key.title=!saved?'Definir atalho':displayKey(saved)+' · '+(ready?'Global · Stream Deck':global?'Não registrado no Windows':'Somente nesta janela');
      key.setAttribute('aria-label',card.querySelector('.trigger span').textContent+' · '+key.title);
      if(!key.textContent)icon(key,'key');
    }
    const count=live.size+Number(p.extra!=='off');
    const editing=capture!==null;
    deck.hidden=!editing||!app.globalKeys; stop.hidden=editing;
    note.textContent=message||(editing?'Atalho · Esc cancela · Del apaga':count?count+' em uso · clique de novo para parar':
      app.globalKeys?'Global: Ctrl, Alt, Win ou F13–F24. Verde = ativo no Windows.':'Atalhos locais · clique no teclado para atribuir.');
    stop.disabled=!count;
  }
  function mode(c){return p.playback[c.id]||(c.slider?'value':'loop');}
  window.addEventListener('blur',()=>{setCapture(null);status();});
  function toggle(c){
    setCapture(null);
    if(p.extra===c.id){p.extra='off';syncGui();app.save();}
    else if(live.has(c.id))live.delete(c.id);
    else{
      const extra=model.def.clips.find(x=>x.id===p.extra);
      if(c.group&&extra?.group===c.group){p.extra='off';app.save();syncGui();}
      if(c.group)for(const [id,v] of live)if(v.c.group===c.group)live.delete(id);
      live.set(c.id,{c,start:performance.now()});
    }
    status();
    if(panel.hidden)app.toast(label(c)+(live.has(c.id)?' · ligado':' · desligado'));
  }
  function gestures(){
    const find=el(body,'label','find');icon(find,'search');
    const input=el(find,'input');input.type='search';input.placeholder='Buscar animação…';input.value=query;
    const results=el(body,'div');
    input.oninput=()=>{query=input.value;setCapture(null);list();};
    function list(){
      cards.clear();results.replaceChildren();
      const groups=new Map();
      for(const c of model.def.clips){
        const g=group(c);
        if(!normal(label(c)+' '+g).includes(normal(query.trim())))continue;
        if(!groups.has(g))groups.set(g,[]);
        groups.get(g).push(c);
      }
      if(!groups.size)el(results,'p','empty',query?'Nenhuma animação encontrada.':'Sem animações disponíveis. Você ainda pode configurar olhos e boca.');
      const rank=g=>g==='Expressões'?0:g==='Movimentos e canais'?2:1;
      for(const [g,clips] of [...groups].sort((a,b)=>rank(a[0])-rank(b[0]))){
        const h=el(results,'h4','',g);el(h,'span','',clips.length);
        const grid=el(results,'div','gest-grid');
        for(const c of clips){
          const id=c.id,card=el(grid,'div','gesture'),name=label(c);
          const go=btn(card,'trigger','',()=>toggle(c),name+' · #'+id);icon(go,symbol(name));el(go,'span','',name);
          const key=btn(card,'key','',()=>{setCapture(capture===id?null:id);status();},'Atalho: '+name);
          card.dataset.clip=id;cards.set(id,{card,key});
          if(c.frames!==1||c.slider){
            const row=el(card,'div','play-options');
            const select=el(row,'select');select.setAttribute('aria-label','Reprodução: '+name);
            for(const [k,v] of [['loop','Repetir'],['once','Uma vez'],['value','Quadro']])el(select,'option','',v).value=k;
            select.value=mode(c);
            const r=el(row,'input');r.type='range';r.min=0;r.max=1;r.step=.01;r.value=p.values[id]??.5;
            r.hidden=mode(c)!=='value';r.setAttribute('aria-label','Quadro: '+name);
            r.oninput=()=>{p.values[id]=+r.value;if(p.extra===id){p.extra='off';syncGui();}if(!live.has(id))toggle(c);app.save();};
            select.onchange=()=>{p.playback[id]=select.value;r.hidden=mode(c)!=='value';if(live.has(id))live.get(id).start=performance.now();app.save();select.blur();};
          }
        }
      }
      status();
    }
    list();
  }
  function render(){
    setCapture(null);preview=0;body.replaceChildren();cards.clear();body.scrollTop=0;
    name.textContent=model?.name||app.trackingProfile?.label||'Skin PNG';name.title=name.textContent;
    for(const [id,b] of tabs)b.setAttribute('aria-pressed',String(id===tab));
    foot.hidden=!model||tab!=='gestures';
    general.hidden=tab!=='options';body.hidden=!general.hidden;
    if(tab==='options'){updateParts();return;}
    if(tab==='gestures')gestures();
    else facePanel(body,p.look,tab,app,render,syncGui,kind=>{
      blinkOnly=kind==='blink';previewLevel=mouthFrames.indexOf(kind);
      preview=performance.now()+(blinkOnly?900:previewLevel>=0?1500:2300);
    });
  }
  function taken(k){return !!p&&Object.values(p.keys).some(v=>v?.toLowerCase()===k);}
  function bindings(){
    if(!model||model!==app.cpm)return null;
    const keys={};
    for(const c of model.def.clips){
      const k=p.keys[c.id];
      if(isGlobalKey(k)&&bindable(k)&&!reserved(k.toLowerCase()))keys[c.id]=k;
    }
    return {model:model.trackingId,keys};
  }
  function matches(m,id){
    return model&&model===app.cpm&&model.trackingId===m.model&&String(id)===m.id&&p.keys[id]===m.key;
  }
  function registered(rows){registrations=rows;status();}
  function trigger(m){
    if(capture!==null||!model||!matches(m,m.id)||!registrations.some(r=>matches(r,m.id)))return;
    const clip=model.def.clips.find(c=>String(c.id)===m.id);
    if(clip)toggle(clip);
  }
  function reserved(k){
    const s=app.settings;
    return ['c','g','h','f5'].includes(k)||[s.poses.keys,s.cameras.keys,s.emotes.keys,{record:s.recording.key}].some(map=>Object.values(map).some(key=>key?.toLowerCase()===k));
  }
  function assign(key){
    if(capture===null||!p)return;
    const k=key.toLowerCase();
    if(!k)delete p.keys[capture];
    else{
      if(reserved(k))return status('Tecla reservada. Escolha outra.');
      if(!bindable(key))return status('Use letra, número ou F1–F24.');
      if(taken(k)&&p.keys[capture]?.toLowerCase()!==k)return status('Atalho em uso por outro gesto.');
      p.keys[capture]=isGlobalKey(key)?key:k;
    }
    app.save();
    // Send the new mapping while still paused so an old assignment never reactivates.
    if(app.globalKeys)app.pushState(true);
    setCapture(null);status();
    if(key&&!isGlobalKey(key))status(displayKey(key)+' · só nesta janela. Para o Stream Deck, use F13–F24.');
  }
  window.addEventListener('keydown',event=>{
    if(document.querySelector('dialog[open]')||event.isComposing)return;
    const raw=event.key.toLowerCase(), plain=!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey;
    const combo=hotkey(event),k=combo?.toLowerCase();
    const eat=()=>{event.preventDefault();event.stopImmediatePropagation();};
    if(capture!==null){
      if(event.target===deck&&['arrowup','arrowdown','enter','tab',' '].includes(raw))return;
      if(raw==='tab'){setCapture(null);status();return;}
      eat();if(event.repeat)return;
      if(raw==='escape'){setCapture(null);status();return;}
      if(raw==='backspace'||raw==='delete')assign('');
      else if(combo)assign(combo);
      return;
    }
    if(plain&&raw==='escape'&&!panel.hidden){eat();show(false);return;}
    if(event.target.matches?.('input:not([type=range]):not([type=checkbox]),textarea,select,[contenteditable=true]'))return;
    if(model&&plain&&raw==='g'){eat();if(!event.repeat){const go=panel.hidden||tab==='options';if(go)tab='gestures';show(go);}return;}
    if(!model||!k)return;
    const chosen=taken(k)?k:plain&&taken(raw)?raw:null;
    if(!chosen)return;
    const clip=model.def.clips.find(c=>p.keys[c.id]?.toLowerCase()===chosen);
    if(clip){
      eat();
      if(!event.repeat&&!app.registeredKeys?.has(chosen))toggle(clip);
    }
  },true);
  function tick(pose,now){
    pose.gestures=undefined;pose.gestureModel=undefined;
    if(!model)return;
    if(preview>now){
      const t=(2300+now-preview)/2300;
      pose.expr={...pose.expr};
      if(tab==='eyes'){
        pose.expr.gx=blinkOnly?0:Math.sin(2*Math.PI*t);pose.expr.gy=blinkOnly?0:.45*Math.cos(2*Math.PI*t);
        pose.expr.lidL=pose.expr.lidR=Number(blinkOnly||t>.84&&t<.93);
      }else{
        const amount=previewLevel>=0?previewLevel/2:Math.abs(Math.sin(2*Math.PI*t));
        pose.mouthLevel=Math.round(amount*2);pose.expr.jaw=pose.talk=amount;
      }
    }
    if(!live.size)return;
    pose.gestureModel=model.name;pose.gestures={};
    for(const [id,{c,start}] of live){
      const t=Math.max(0,now-start)/Math.max(1,c.duration),kind=mode(c);
      if(kind==='once'&&t>=1){live.delete(id);status();continue;}
      pose.gestures[id]={f:kind==='value'?(p.values[id]??.5):t%1,loop:kind==='loop'};
    }
  }
  refresh();if(matchMedia('(min-width: 801px)').matches)show(true);
  return {refresh,tick,taken,bindings,registered,trigger};
}

function winkControl(body,app,syncGui){
  const s=app.settings;
    const label=el(body,'label','switch','Piscar um olho de cada vez');
    const toggle=el(label,'input');toggle.type='checkbox';toggle.id='eyes-winks';
    toggle.checked=s.tracking.winks&&s.tracking.detectBlinks&&!s.accessibility.oneEye;
    toggle.disabled=!!s.accessibility.oneEye;
    if(toggle.disabled)label.title='Em Acessibilidade, selecione Ambos.';
    toggle.onchange=()=>{
      s.tracking.winks=toggle.checked;
      if(toggle.checked)s.tracking.detectBlinks=true;
      syncGui();app.save();
    };
}

function facePanel(body,look,part,app,render,syncGui,preview){
  const o=look[part],eyes=part==='eyes',native=o.style==='native';
  const s=app.settings;
  function save(){
    if(o.on&&(!s.cpmMotion.enabled||s.model.cpmFace)){
      s.cpmMotion.enabled=true;s.model.cpmFace=false;syncGui();
    }
    app.save();
  }
  function change(fn){
    const top=body.scrollTop;fn();save();render();body.scrollTop=top;
  }
  function check(node,text,key){
    const label=el(node,'label','switch',text),b=el(label,'input');
    b.type='checkbox';b.checked=o[key];b.id=part+'-'+key;
    b.onchange=()=>change(()=>o[key]=b.checked);
  }
  check(body,eyes?'Ativar olhos':'Ativar boca','on');
  if(s.model.cpmFace||!s.cpmMotion.enabled)el(body,'p','tip','Ajustar aqui ativa o rosto CPM no lugar da sobreposição do editor.');
  if(!o.on){el(body,'p','empty','Rastreamento desligado. O desenho original da skin fica visível.');return;}
  if(eyes){
    winkControl(body,app,syncGui);
  }
  const styles=el(body,'div','styles'),custom=o.style==='custom';
  for(const [key,label] of Object.entries(looks[part])){
    const b=btn(styles,'style','',()=>change(()=>{
      o.style=key;
      if(eyes&&key==='isaac')o.split=true;
    }));
    if(key==='native')icon(b,'layer');else b.append(thumbnail(part,key));
    b.dataset.style=key;b.setAttribute('aria-pressed',String(key===o.style));el(b,'span','',label);
  }
  if(!eyes)styles.classList.add('mouth-styles');
  {
    const slot=btn(styles,'style create','',()=>change(()=>{
      if(!o.art){
        if(eyes){o.art=copyEye(native?'star':o.style);o.hue=0;}
        else o.art=copyMouth(native?'cat':o.style);
      }
      o.style='custom';
    }));
    slot.dataset.style='custom';slot.setAttribute('aria-pressed',String(custom));
    if(o.art)slot.append(thumbnail(part,'custom',o.art));else el(slot,'b','','+');
    el(slot,'span','',o.art?(eyes?'Meu olho':'Minha boca'):'Criar');
    if(!eyes&&!native){
      const row=el(body,'div','pair mouth-cover');
      check(row,'Fundo de pele','cover');
      if(o.cover)color(row,'Pele',look.skin||app.cpm.surface?.tone||'#ca9076',v=>look.skin=v,'cover-color');
      else el(row,'small','','Só o desenho');
    }
    if(eyes&&!native){
      if(app.cpm.def.eyeShell)check(body,'Olhos à frente do cabelo','front');
      if(app.cpm.surface?.hasSockets&&app.cpm.motion.pupils.size)check(body,'Preencher recortes da skin','patchSockets');
      check(body,'Mostrar fundo','background');
      if(o.background)check(body,'Mover fundo com a pupila','follow');
    }
    if(!eyes&&s.audio.mouthOff)el(body,'p','tip','A boca está desativada em Mouth. Ative-a para ver o desenho.');
    if(custom)painter(body,o,save,slot,preview,part);
  }
  function slider(parent,label,k,min,max,step=.05){
    const row=el(parent,'label','range',label),num=el(row,'output'),range=el(row,'input',k);
    range.type='range';range.min=min;range.max=max;range.step=step;range.value=o[k];range.id=part+'-'+k;
    const display=()=>{
      num.textContent=k==='hue'?o[k]+'°':k==='w'||k==='h'?Math.round(o[k]*100)+'%':o[k].toFixed(2);
      range.style.setProperty('--percent',(o[k]-min)/(max-min)*100+'%');
    };
    range.oninput=()=>{o[k]=+range.value;display();save();};
    range.ondblclick=()=>{range.value=defaults(part)[k];range.oninput();};display();
  }
  function color(row,label,value,fn,id){
    const c=el(row,'label','swatch',label),input=el(c,'input');
    input.type='color';input.value=value;input.id=id;input.oninput=()=>{fn(input.value);save();};
  }
  const size=el(body,'div','adjust');
  slider(size,'Largura','w',.35,2);slider(size,'Altura','h',.35,2);
  slider(size,'Horizontal','x',-3,3);slider(size,'Vertical','y',-4,2);
  if(eyes){
    slider(body,'Distância do centro','gap',-1.5,1.5);
    const colors=el(body,'div','colors');
    if(!custom){
      const row=el(colors,'div','pair');
      color(row,o.split?'Esquerda':'Cor da pupila',pigment(o,-1),v=>o.color=v,'pupil-color');
      if(o.split)color(row,'Direita',o.second,v=>o.second=v,'pupil-other');
      btn(row,'subtle','Original',()=>change(()=>{o.color='';o.split=false;o.hue=0;}));
      check(colors,'Uma cor de cada lado','split');
    }
    slider(colors,'Matiz da pupila','hue',-180,180,1);
  }
  if(eyes&&!native){
    const row=el(body,'div','pair');
    check(row,'Cobrir original','cover');
    if(o.cover)color(row,'Pele',look.skin||app.cpm.surface?.tone||'#ca9076',v=>look.skin=v,'cover-color');
  }
  const actions=el(body,'div','pair');
  icon(btn(actions,'test',eyes?'Testar olhar':'Testar fala',()=>{save();preview();}),'play');
  btn(actions,'subtle','Restaurar',()=>change(()=>{const art=o.art;look[part]=defaults(part);if(art)look[part].art=art;}));
  const m=app.cpm.motion;
  const hint=native?(eyes?(m.pupils.size?'Ajustes aplicados às pupilas do modelo.':'Ajustes na textura da skin.'):(m.lips.size?'A boca nativa muda durante a fala.':'Abertura desenhada durante a fala.')):eyes?'Para alinhar o desenho, ajuste a posição e o tom de pele.':'Se a boca original aparecer por baixo, ligue Fundo de pele.';
  el(body,'p','tip',native&&!(eyes?m.pupils.size:m.lips.size)&&(!app.cpm.surface||!s.cpmMotion.paint)?'Sem canal automático. Escolha um estilo acima.':hint);
}

// Full body changes body parts, not the per-avatar choice of arm solver.
function trackingControls(parent,app){
  const group=el(parent,'fieldset','tracking-parts');
  el(group,'legend','','Rastreamento');
  const {tracking,arms,legs}=app.settings;
  const channels=[
    ['head','Cabeça',tracking,'headEnabled'],
    ['arms','Braços',arms,'enabled'],
    ['torso','Torso',tracking,'torsoEnabled'],
    ['legs','Pernas',legs,'enabled'],
  ];
  const inputs=new Map();
  const needsBody=()=>arms.enabled||tracking.torsoEnabled||legs.enabled;
  for(const [id,title,obj,key] of [...channels,['depth','Profundidade',arms,'depthEnabled'],['all','Completo']]){
    const label=el(group,'label');
    if(id==='depth')label.title='Braços: use a palma e o pulso para detectar a mão à frente. Desative para usar o rastreamento clássico.';
    if(id==='all')label.title='Ativar ou desativar as quatro partes do corpo sem alterar a profundidade.';
    const input=el(label,'input');input.type='checkbox';input.dataset.track=id;
    el(label,'span','',title);inputs.set(id,input);
    input.onchange=()=>{
      const before=needsBody(),wasArms=arms.enabled;
      if(id==='all')for(const [,,owner,prop] of channels)owner[prop]=input.checked;
      else obj[key]=input.checked;
      if(!arms.enabled)app.armFilter.reset();
      if(!legs.enabled)app.bodyTracking.legFilter.reset();
      if(id==='depth'||before!==needsBody()||wasArms!==arms.enabled)app.applyArms();
      update();app.save();
    };
  }
  const hint=el(group,'small','track-help');
  function update(){
    hint.textContent=legs.enabled&&!app.settings.model.showLegs?'Pernas ocultas em Avatar → Corpo e camadas.':'Ajustes por skin • Salvos automaticamente';
    let count=0;
    for(const [id,,owner,key] of channels){
      const input=inputs.get(id);input.checked=!!owner[key];
      if(input.checked)count++;
    }
    inputs.get('depth').checked=arms.depthEnabled!==false;
    app.refreshDepth?.();
    const all=inputs.get('all');all.checked=count===channels.length;
    all.indeterminate=!!count&&!all.checked;
  }
  return update;
}

