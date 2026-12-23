// OSF / NVIDIA share the exact webcam frame used by the body and hand detectors.
// A single frame in flight bounds latency. No duplicate ticks are counted as detections.
export function external(id){return id==='osf'||id==='nvidia'}
export async function openFace(mode){
  const api=globalThis.foxTracker;
  if(!api)throw Error('DESKTOP');
  const {id,error}=await api.open(mode);
  if(!id)throw Error(error||'INIT');
  let pending=false,closed=false,ctx;
  const canvas=document.createElement('canvas');
  canvas.width=640;canvas.height=480;
  return {native:true,
    submit(frame,accept,reject){
      if(pending||closed)return;
      const scale=Math.min(640/frame.width,480/frame.height);
      const w=frame.width*scale,h=frame.height*scale,x=(640-w)/2,y=(480-h)/2;
      ctx??=canvas.getContext('2d',{willReadFrequently:true,alpha:false});
      ctx.fillStyle='#000';ctx.fillRect(0,0,640,480);
      ctx.drawImage(frame,x,y,w,h);
      const pixels=new Uint8Array(ctx.getImageData(0,0,640,480).data.buffer);
      pending=true;
      api.frame(id,pixels).then(result=>{
        if(closed)return;
        if(result.error||!('face' in result))throw Error(result.error||'FRAME');
        const face=result.face;
        if(!face){accept(null,null);return}
        const lm=[];
        for(let i=0;i<face.points.length;i+=2)
          lm.push({x:(face.points[i]-x)/w,y:(face.points[i+1]-y)/h});
        accept(face.raw,lm);
      }).catch(e=>{if(!closed)reject(e)}).finally(()=>{pending=false});
    },
    close(){if(closed)return;closed=true;canvas.width=0;api.close(id).catch(()=>{})}
  };
}

export function submitNative(tracker,task,run,frame,started){
  const active=task.landmarker,stream=tracker.stream;
  const current=()=>tracker.stream===stream&&!!stream&&task.landmarker===active&&tracker.trial===run;
  active.submit(frame,(raw,lm)=>{
    if(!current())return;
    const now=performance.now(),cost=now-started;
    tracker.faceMs+=(cost-tracker.faceMs)*.1;
    tracker.raw=raw;tracker.landmarks=lm;
    if(lm){tracker.lastSeen=now;tracker.lastLandmarks=lm}
    tracker.seq++;tracker._frames++;
    if(now-tracker._fpsT>=1000){
      tracker.fps=1000*tracker._frames/(now-tracker._fpsT);
      tracker._frames=0;tracker._fpsT=now;
    }
    run?.frame(cost,!!raw,!!tracker.poseImage);
  },error=>{
    if(!current())return;
    if(run){run.error=error;return}
    tracker.raw=tracker.landmarks=null;
    active.close();
    tracker.onNativeFailure?.(task.mode);
  });
}
