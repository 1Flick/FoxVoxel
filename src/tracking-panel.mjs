import {modes,saveMode,readMode,describe,testModes,recommend} from './tracking-bench.mjs';

export function trackingPanel(app,folder,pt){
  const tr=app.tracker;
  const word=(a,b)=>pt?a:b;
  const labels=[word('Clássico · Auto','Classic · Auto'),'Lite · CPU','Lite · GPU','Full · CPU','Full · GPU'];
  const name=id=>labels[modes.indexOf(id)];
  const state={mode:readMode(),test};
  let job=null, switching=false;
  const choose=folder.add(state,'mode',Object.fromEntries(modes.map((id,i)=>[labels[i],id])))
    .name(word('Modelo','Model')).onChange(select);
  const caption=word('Testar neste PC','Test on this PC');
  const button=folder.add(state,'test').name(caption);
  const note=document.createElement('div');
  note.className='tracking-comparison';
  note.setAttribute('aria-live','polite');
  folder.$children.append(note);
  const hint=word('MediaPipe · Lite e Full mudam o modelo corporal. Sem corpo, o teste compara apenas CPU e GPU. Funciona com ou sem jogo aberto.',
    'MediaPipe · Lite and Full change the body model. With body off, only CPU and GPU are compared. No game required.');
  note.textContent=hint;

  const busy=()=>{
    choose.disable(!!job||switching);
    button.disable(switching).name(job?word('Cancelar teste','Cancel test'):caption);
    const quality=app.bodyQuality;
    if(quality){
      quality.disable(!!job||switching||state.mode!=='classic');
      quality.domElement.style.display=state.mode==='classic'?'':'none';
    }
  };
  app.trackerModeChanged=()=>{
    if(!switching){state.mode=tr.mode;choose.updateDisplay();busy()}
  };
  app.abortTrackerTest=()=>job?.abort();
  const signature=()=>JSON.stringify(describe(app.settings));
  const line=(text,css='')=>{
    const row=document.createElement('div');
    row.textContent=text;row.className=css;note.append(row);return row;
  };
  function results(rows){
    const best=recommend(rows);
    note.replaceChildren();
    if(best)line(word('Recomendado: ','Recommended: ')+name(best.id),'winner');
    else line(word('Sem comparação suficiente. Mantenha o rosto visível e tente de novo.',
      'Not enough data. Keep your face in view and try again.'));
    for(const {id,stats} of rows){
      const text=stats?Math.round(stats.fps)+' fps · '+stats.cost.toFixed(1)+' ms · '+Math.round(100*stats.face)+'%':word('Indisponível','Unavailable');
      const row=line(name(id),'stat');
      const values=document.createElement('span');values.textContent=text;row.append(values);
    }
    line(word('FPS do tracking · custo p90 · rosto detectado. Sua seleção não mudou.',
      'Tracking FPS · p90 cost · face detected. Selection unchanged.'));
  }
  async function test(){
    if(job){job.abort();return}
    if(switching||app.camStarting)return;
    if(!tr.running){
      note.textContent=word('Ligue a webcam e clique em Testar neste PC. Não precisa abrir o Minecraft.',
        'Start the webcam, then click Test on this PC. No game needed.');
      return;
    }
    const current=job=new AbortController();
    const config=signature();
    busy();
    note.replaceChildren();
    const status=line('','winner');
    const progress=document.createElement('progress');progress.max=100;note.append(progress);
    line(word('Olhe para a câmera e mova a cabeça. As imagens não são salvas pelo teste.',
      'Look at the camera and move your head. The test does not save frames.'));
    try{
      const rows=await testModes(tr,describe(app.settings),current.signal,(id,done,v,n)=>{
        if(signature()!==config)current.abort();
        status.textContent=(done.length+1)+'/'+n+' · '+name(id);
        progress.value=(done.length*100+v)/n;
      });
      results(rows);
    }catch{
      note.textContent=word('Teste interrompido. Modelo mantido.','Test stopped. Model unchanged.');
    }finally{
      job=null;busy();
    }
  }
  async function select(id){
    if(job||switching||app.camStarting){
      state.mode=readMode();choose.updateDisplay();return;
    }
    const previous=tr.fileset?tr.mode:readMode();
    const config=signature();
    switching=true;busy();
    note.textContent=word('Carregando ','Loading ')+name(id)+'…';
    try{
      if(tr.fileset){
        const next=await tr.prepare(id,describe(app.settings));
        if(signature()!==config){next.disposeTasks();throw Error('Settings changed')}
        tr.adopt(next);
      }
      if(!saveMode(id))note.textContent=word('Preferência não salva.','Preference not saved.');
      else note.textContent=word('Selecionado: ','Selected: ')+name(id)+'. '+hint;
    }catch{
      state.mode=previous;choose.updateDisplay();
      note.textContent=word('Modelo indisponível. Mantido: ','Unavailable. Kept: ')+name(previous);
    }finally{switching=false;busy()}
  }
  busy();
  return busy;
}
