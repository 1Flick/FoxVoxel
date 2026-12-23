import assert from 'node:assert/strict';
import {backend,quality,readMode,saveMode,describe,summary,leaders,recommend,testModes} from '../src/tracking-bench.mjs';
let saved;global.localStorage={getItem:()=>saved,setItem:(k,v)=>saved=v};
assert.equal(readMode(),'classic');saveMode('cpu-lite');assert.equal(readMode(),'cpu-lite');saved='invalid';assert.equal(readMode(),'classic');
assert.equal(backend('classic'),null);assert.equal(backend('gpu-lite'),'GPU');assert.equal(backend('cpu-full'),'CPU');
assert.equal(quality('classic','full'),'full');assert.equal(quality('gpu-lite','full'),'lite');assert.equal(quality('cpu-full',null),null);
let cfg=describe({arms:{enabled:false},legs:{enabled:false},tracking:{},perf:{}});
assert.equal(cfg.pose,null);assert.equal(cfg.hands,false);
const measure=(cost,face=true)=>summary(Array.from({length:45},(_,i)=>({cost,face,body:true,gap:33,time:i*33})),30,true);
assert.equal(measure(1,false).score,0);assert.equal(summary([],30,false),null);
assert.equal(recommend([{id:'classic',stats:measure(32)}]),null);
assert.equal(recommend([{id:'cpu-full',stats:measure(12)},{id:'classic',stats:measure(13)}]).id,'cpu-full');
const rows=['classic','cpu-lite','gpu-lite','cpu-full','gpu-full','osf','nvidia'].map((id,j)=>{
  const fps=[30,19,30,17,30,30,30][j],cost=[16.2,58.2,13.4,62.5,15.1,14.2,14][j];
  return {id,stats:summary(Array.from({length:61},(_,i)=>({time:i*1000/fps,cost,face:true,body:true,gap:1000/fps})),30,true)};
});
assert.equal(recommend(rows).id,'gpu-lite');
assert.equal(recommend([...rows].reverse()).id,'gpu-lite');
const a={id:'classic',stats:{score:.95}},b={id:'osf',stats:{score:.95}};
assert.deepEqual(leaders([a,b]),[a,b]);assert.equal(recommend([b,a]),null);
assert.equal(recommend([a,b,{id:'nvidia',stats:{score:.950001}}]).id,'nvidia');
assert.equal(recommend([a,...rows.slice(1)]),a);
assert.deepEqual(leaders([a,{stats:null},{stats:{score:0}},{stats:{score:Infinity}}]),[]);
console.log('ok: unbiased scores, seven profiles, order, ties, full precision and insufficient data');
assert.equal(recommend([{id:'gpu-lite',stats:measure(7)},{id:'classic',stats:measure(31)},{id:'cpu-lite',stats:measure(1,false)}]).id,'gpu-lite');
const ctrl=new AbortController();
let disposed=0,now=0;
const t={running:true,mode:'classic',stream:{},camFps:30,landmarker:{},prepare:async id=>{
 if(id==='gpu-lite')throw Error('unsupported');
 return {landmarker:{},pose:{},handTask:{},disposeTasks(){disposed++}};
}};
const timer=global.setTimeout,perf=global.performance;
global.performance={now:()=>now};global.setTimeout=fn=>{now+=34;t.trial?.frame(t.trial.candidate===t?29:4,true,true);fn()};
try{
 const counts=new Map(),measured=new Set();
 const rows=await testModes(t,cfg,ctrl.signal,(id,done,p,n,seconds)=>{
   if(seconds===null)counts.set(id,{start:now,seq:new Set()});
   else if(seconds>0)counts.get(id).seq.add(seconds);
   else {assert(now-counts.get(id).start>=5000);measured.add(id)}
 });
 for(const id of ['classic','cpu-lite']){
   assert.deepEqual([...counts.get(id).seq],[5,4,3,2,1]);assert(measured.has(id));
 }
 assert(!measured.has('gpu-lite'));
 assert.deepEqual(rows.map(x=>x.id),['classic','cpu-lite','gpu-lite','osf','nvidia']);assert.equal(rows[2].stats,null);
 assert.equal(recommend(rows).id,'cpu-lite');assert.equal(t.mode,'classic');assert.equal(disposed,1);assert.equal(t.trial,null);
 t.pose={};t.handTask={};
 const all=await testModes(t,{pose:'full',hands:true},ctrl.signal,()=>{});
 assert.equal(all.length,7);assert.equal(disposed,4);
 await assert.rejects(testModes(t,cfg,ctrl.signal,(id,r,v)=>{if(id==='cpu-lite'&&v>0)ctrl.abort()}),/Cancelled/);
 assert.equal(t.trial,null);assert.equal(disposed,5);
 const {measure:sample}=await import('../src/tracking-bench.mjs');
 const fake={running:true,camFps:30};
 let tick=0;
 global.setTimeout=fn=>{
   tick++;now+=tick===2?2800:34;
   const early=tick<=68;
   fake.trial.frame(early?999:4,!early,!early);fn();
 };
 const stats=await sample(fake,fake,new AbortController().signal,true,()=>{});
 assert.equal(stats.cost,4);assert.equal(stats.gap,34);assert.equal(stats.face,1);
 assert.equal(stats.pose,1);assert.equal(fake.trial,null);
 console.log('ok: 5s countdown per working mode, cold stall excluded, clean FPS/gap/p90/pose/face, warmup cancellation');
}finally{global.setTimeout=timer;global.performance=perf}
console.log('ok: tracking models, preference, no game, manual override, no face, GPU failure, cancellation, cleanup');
