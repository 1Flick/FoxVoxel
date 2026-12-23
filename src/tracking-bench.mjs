// A machine preference, never serialized into an avatar or sent to OBS.
import {external} from './native-face.mjs';
const KEY='foxvoxel.tracker.mode.v1';
export const modes=['classic','cpu-lite','gpu-lite','cpu-full','gpu-full','osf','nvidia'];
export function readMode(){
  try{const m=localStorage.getItem(KEY);if(modes.includes(m))return m}catch{}
  return 'classic';
}
export function saveMode(m){
  try{localStorage.setItem(KEY,m);return true}catch{return false}
}
export function backend(mode){
  if(!modes.includes(mode))throw Error('Unknown tracking mode');
  return mode==='classic'||external(mode)?null:mode.split('-')[0].toUpperCase();
}
export function quality(mode,requested){
  return requested&&backend(mode)?mode.split('-')[1]:requested;
}
export function describe(s){
  const body=s.arms.enabled||s.tracking.torsoEnabled||s.legs.enabled;
  return {pose:body?s.arms.quality:null,hands:!!(s.arms.enabled&&s.arms.depthEnabled!==false&&s.arms.handDepth),
    stride:Math.max(1,s.perf.bodyEvery|0)};
}
export function summary(samples,target,body){
  if(samples.length<10)return null;
  const ms=samples.at(-1).time-samples[0].time;
  if(ms<650)return null;
  const fps=(samples.length-1)*1000/ms;
  const face=samples.filter(f=>f.face).length/samples.length;
  const pose=samples.filter(f=>f.body).length/samples.length;
  const p90=key=>samples.map(f=>f[key]).sort((a,b)=>a-b)[Math.ceil(.9*samples.length)-1];
  const cost=p90('cost');
  const gap=p90('gap');
  // Keep some frame budget for rendering and the game. Do not reward high FPS on an empty image.
  const budget=1000/target;
  const score=face<.6?0:(Math.min(fps/target,1)*.46+face*.28+
    .15*Math.max(0,1-cost/budget)+.11*Math.min(1,budget/Math.max(1,gap)))*(body ? .75+.25*pose : 1);
  return {fps,face,pose,cost,gap,score};
}
export function recommend(rows){
  const valid=rows.filter(r=>r.stats?.score>0);
  if(valid.length<2)return null;
  const max=Math.max(...valid.map(r=>r.stats.score));
  // In a close race prefer the default; never change the selection automatically.
  return valid.find(r=>r.id==='classic'&&max-r.stats.score<=.03)||
    valid.reduce((a,b)=>a.stats.score>=b.stats.score?a:b);
}

export const WARMUP_MS=5000;
const pause=()=>new Promise(resolve=>setTimeout(resolve,25));
export async function measure(tracker,candidate,signal,body,progress){
  const start=performance.now(),samples=[];
  let last=0,readyAt=null;
  if(tracker.trial)throw Error('Busy');
  const trial={candidate,frame(cost,face,pose){
    const time=performance.now();
    // Start settling only when this tracker actually produces its first result.
    readyAt??=time+WARMUP_MS;
    if(time-cost<readyAt)return; // also exclude an in-flight frame crossing the boundary
    samples.push({time,cost,face,body:pose,gap:last?time-last:0});
    last=time;
  }};
  tracker.trial=trial;
  try{
    for(;;){
      await pause();
      if(signal.aborted||!tracker.running)throw Error('Cancelled');
      if(trial.error)throw trial.error;
      const now=performance.now();
      if(readyAt===null){
        if(now-start>=12500)throw Error('No frames');
        continue;
      }
      if(now<readyAt){
        progress(70*(1-(readyAt-now)/WARMUP_MS),Math.ceil((readyAt-now)/1000));
        continue;
      }
      const elapsed=samples.length?now-samples[0].time:0;
      progress(70+30*Math.min(1,elapsed/2000),0);
      if(now-readyAt>=12500||elapsed>=4000||samples.length>=12&&samples.at(-1).time-samples[0].time>=2000)break;
    }
    return summary(samples,Math.max(1,Math.min(120,tracker.camFps||30)),body);
  }finally{if(tracker.trial===trial)tracker.trial=null}
}

export async function testModes(tracker,config,signal,notify){
  const stream=tracker.stream;
  const rows=[];
  const list=config.pose?modes:modes.filter(id=>!id.endsWith("-full"));
  const check=()=>{if(signal.aborted||!stream||tracker.stream!==stream)throw Error('Cancelled')};
  for(const id of list){
    check();
    let temp=null;
    notify(id,rows,0,list.length,null);
    await pause();
    try{
      check();
      if(external(id)&&!globalThis.foxTracker){
        rows.push({id,stats:null,error:'DESKTOP'});continue;
      }
      const current=id===tracker.mode;
      const candidate=current?tracker:(temp=await tracker.prepare(id,config));
      check();
      if(!candidate.landmarker||config.pose&&!candidate.pose||config.hands&&!candidate.handTask)throw Error('Incomplete');
      const stats=await measure(tracker,candidate,signal,!!config.pose,(v,seconds)=>notify(id,rows,v,list.length,seconds));
      check();
      rows.push({id,stats});
    }catch(e){check();console.warn("Tracker test",id,e.message);rows.push({id,stats:null,error:e.message})}
    finally{temp?.disposeTasks()}
  }
  check();
  return rows;
}
