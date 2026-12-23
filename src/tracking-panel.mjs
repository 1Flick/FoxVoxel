import {external,openFace} from './native-face.mjs';
import {modes,saveMode,readMode,describe,testModes,leaders} from './tracking-bench.mjs';

export function trackingPanel(app,folder,pt){
  const tr=app.tracker;
  const word=(a,b)=>pt?a:b;
  const labels=[word('Clássico · Auto','Classic · Auto'),'Lite · CPU','Lite · GPU','Full · CPU','Full · GPU','OpenSeeFace','NVIDIA Broadcast · RTX'];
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
  function help(id){
    if(!external(id))return hint;
    const detail=id==='osf' ? word('OpenSeeFace · rosto na CPU.','OpenSeeFace · face on CPU.') :
      word('NVIDIA Broadcast · expressões na RTX (AR SDK).','NVIDIA Broadcast · RTX expressions (AR SDK).');
    return detail+' '+word('Corpo e mãos usam MediaPipe. Calibre de frente após trocar.','Body and hands use MediaPipe. Calibrate after switching.');
  }
  function failure(id,reason){
    if(reason==='DESKTOP')return word('Use o app para Windows','Use Windows app');
    if(reason==='NVIDIA_RUNTIME')return word('Selecione para baixar','Select to download');
    if(reason==='MISSING')return word('Pacote ausente','Pack missing');
    if(id==='nvidia')return word('Requer RTX e AR SDK','RTX and AR SDK required');
    return word('Indisponível','Unavailable');
  }
  note.textContent=help(state.mode);

  const busy=()=>{
    choose.disable(!!job||switching);
    button.disable(switching).name(job?word('Cancelar teste','Cancel test'):caption);
    const quality=app.bodyQuality;
    if(quality){
      const manual=state.mode==='classic'||external(state.mode);
      quality.disable(!!job||switching||!manual);
      quality.domElement.style.display=manual?'':'none';
    }
  };
  tr.onNativeFailure=async id=>{
    if(tr.mode!==id||switching)return;
    await select('classic');
    note.textContent=name(id)+' · '+word('Conexão perdida. Modelo: ','Connection lost. Model: ')+name(tr.mode);
  };
  app.trackerModeChanged=()=>{
    if(tr.lastEngineError){
      const {id,reason}=tr.lastEngineError;tr.lastEngineError=null;
      note.textContent=name(id)+' · '+failure(id,reason)+'. '+name(tr.mode);
    }
    if(!switching){state.mode=tr.mode;choose.updateDisplay();busy()}
  };
  app.abortTrackerTest=()=>job?.abort();
  const signature=()=>JSON.stringify(describe(app.settings));
  const line=(text,css='')=>{
    const row=document.createElement('div');
    row.textContent=text;row.className=css;note.append(row);return row;
  };
  function results(rows){
    const best=leaders(rows);
    const number=new Intl.NumberFormat(pt?'pt-BR':'en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
    note.replaceChildren();
    if(best.length){
      const title=best.length===1?word('Recomendado: ','Recommended: '):word('Empate: ','Tie: ');
      line(title+best.map(r=>name(r.id)).join(' / '),'winner');
    }else line(word('Sem comparação suficiente. Mantenha o rosto visível e tente de novo.',
      'Not enough data. Keep your face in view and try again.'));
    const rank=r=>Number.isFinite(r.stats?.score)?r.stats.score:-1;
    for(const row of [...rows].sort((a,b)=>rank(b)-rank(a))){
      const {id,stats,error}=row;
      const item=line(name(id),best.includes(row)?'stat leader':'stat');
      const score=document.createElement('strong');
      score.textContent=rank(row)<0?'—':number.format(100*stats.score)+'/100';
      const detail=document.createElement('span');
      detail.textContent=rank(row)>=0?Math.round(stats.fps)+' fps · '+stats.cost.toFixed(1)+' ms · '+Math.round(100*stats.face)+'%':
        error?failure(id,error):word('Sem amostras suficientes','Not enough samples');
      item.append(score,detail);
    }
    line(word('FPS · custo p90 · rosto detectado. A nota também considera a estabilidade e, se ativo, o corpo. Ranking sem arredondar. Sua seleção não mudou.',
      'FPS · p90 cost · face detected. Scores also factor in stability and body detection when enabled. Ranked before rounding. Selection unchanged.'));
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
      const rows=await testModes(tr,describe(app.settings),current.signal,(id,done,v,n,seconds)=>{
        if(signature()!==config)current.abort();
        const phase=seconds===null?word('Carregando…','Loading…'):seconds>0?
          word('Estabilizando · ','Warming up · ')+seconds+' s':word('Medindo…','Measuring…');
        const label=(done.length+1)+'/'+n+' · '+name(id)+' · '+phase;
        if(status.textContent!==label)status.textContent=label;
        progress.value=(done.length*100+v)/n;
      });
      results(rows);
    }catch{
      note.textContent=word('Teste interrompido. Modelo mantido.','Test stopped. Model unchanged.');
    }finally{
      job=null;busy();
    }
  }
  async function downloadRTX(){
    const api=globalThis.foxTracker;
    if(!api?.requestRTX)return;
    note.textContent=word('Verificando sua RTX…','Checking RTX compatibility…');
    let label,bar;
    const unsubscribe=api.progressRTX(percent=>{
      if(!bar){
        note.replaceChildren();
        label=line('','winner');
        bar=document.createElement('progress');bar.max=100;note.append(bar);
        const cancel=document.createElement('button');cancel.type='button';
        cancel.textContent=word('Cancelar download','Cancel download');
        cancel.onclick=()=>api.cancelRTX();note.append(cancel);
      }
      label.textContent=percent===100?word('Verificando assinatura…','Verifying signature…'):
        'NVIDIA AR SDK · '+percent+'%';
      bar.value=percent;
    });
    let state;
    try{state=await api.requestRTX(pt)}catch{state='error'}finally{unsubscribe()}
    const messages={
      ready:word('Download verificado. Abra o instalador na pasta exibida. Após instalar, escolha NVIDIA Broadcast de novo.',
        'Download verified. Open the installer in the folder shown, then select NVIDIA Broadcast again.'),
      cancelled:word('Download cancelado. Modelo mantido.','Download cancelled. Model unchanged.'),
      unsupported:word('Não foi encontrada uma GPU NVIDIA RTX compatível.','No supported NVIDIA RTX GPU detected.'),
      unknown:word('Série RTX não identificada. Escolha o pacote no site oficial.','Unknown RTX series. Choose the package on the official site.'),
      signature:word('Assinatura não confirmada. Instalador descartado.','Signature not verified. Installer discarded.'),
      error:word('Não foi possível concluir o download.','Download could not be completed.')
    };
    note.textContent=messages[state]||messages.error;
    if(['signature','unknown','error'].includes(state)){
      const link=document.createElement('button');link.type='button';
      link.textContent=word('Site oficial da NVIDIA','NVIDIA website');link.onclick=()=>api.helpRTX();
      note.append(link);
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
      if(!tr.fileset&&external(id)){
        const probe=await openFace(id);
        probe.close();
      }
      if(tr.fileset){
        const next=await tr.prepare(id,describe(app.settings));
        if(signature()!==config){next.disposeTasks();throw Error('Settings changed')}
        tr.adopt(next);
      }
      state.mode=id;choose.updateDisplay();
      if(!saveMode(id))note.textContent=word('Preferência não salva.','Preference not saved.');
      else note.textContent=word('Selecionado: ','Selected: ')+name(id)+'. '+help(id);
    }catch(e){
      state.mode=previous;choose.updateDisplay();
      if(id==='nvidia'&&e.message==='NVIDIA_RUNTIME')await downloadRTX();
      else note.textContent=name(id)+' · '+failure(id,e.message)+'. '+word('Mantido: ','Kept: ')+name(previous);
    }finally{switching=false;busy()}
  }
  busy();
  return busy;
}
