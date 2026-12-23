import assert from 'node:assert/strict';
import {backend,quality,readMode,saveMode,describe,summary,recommend,testModes} from '../src/tracking-bench.mjs';
let saved;global.localStorage={getItem:()=>saved,setItem:(k,v)=>saved=v};
assert.equal(readMode(),'classic');saveMode('cpu-lite');assert.equal(readMode(),'cpu-lite');saved='invalid';assert.equal(readMode(),'classic');
assert.equal(backend('classic'),null);assert.equal(backend('gpu-lite'),'GPU');assert.equal(backend('cpu-full'),'CPU');
assert.equal(quality('classic','full'),'full');assert.equal(quality('gpu-lite','full'),'lite');assert.equal(quality('cpu-full',null),null);
let cfg=describe({arms:{enabled:false},legs:{enabled:false},tracking:{},perf:{}});
assert.equal(cfg.pose,null);assert.equal(cfg.hands,false);
const measure=(cost,face=true)=>summary(Array.from({length:45},(_,i)=>({cost,face,body:true,gap:33,time:i*33})),30,true);
assert.equal(measure(1,false).score,0);assert.equal(summary([],30,false),null);
assert.equal(recommend([{id:'classic',stats:measure(32)}]),null);
assert.equal(recommend([{id:'cpu-full',stats:measure(12)},{id:'classic',stats:measure(13)}]).id,'classic');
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
 const rows=await testModes(t,cfg,ctrl.signal,()=>{});
 assert.deepEqual(rows.map(x=>x.id),['classic','cpu-lite','gpu-lite','osf','nvidia']);assert.equal(rows[2].stats,null);
 assert.equal(recommend(rows).id,'cpu-lite');assert.equal(t.mode,'classic');assert.equal(disposed,1);assert.equal(t.trial,null);
 t.pose={};t.handTask={};
 const all=await testModes(t,{pose:'full',hands:true},ctrl.signal,()=>{});
 assert.equal(all.length,7);assert.equal(disposed,4);
 await assert.rejects(testModes(t,cfg,ctrl.signal,(id,r,v)=>{if(id==='cpu-lite'&&v>0)ctrl.abort()}),/Cancelled/);
 assert.equal(t.trial,null);assert.equal(disposed,5);
}finally{global.setTimeout=timer;global.performance=perf}
console.log('ok: tracking models, preference, no game, manual override, no face, GPU failure, cancellation, cleanup');
