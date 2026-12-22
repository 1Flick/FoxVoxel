import {limbResponse} from './motion-filter.mjs';
import {Vector3,Quaternion} from 'three';

const down=new Vector3(0,-1,0);
const thigh=new Vector3(),shin=new Vector3();
const hipQ=new Quaternion(),kneeQ=new Quaternion();
const joint=()=>({q:new Quaternion(),qe:new Quaternion(),w:0,seen:false});
const visible=(p,min)=>p&&p.visibility>=min&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;
function segment(a,b,mirror,out){
  if(!a||!b)return false;
  out.set((b.x-a.x)*(mirror?-1:1),a.y-b.y,(a.z-b.z)*.85);
  const d=out.length();
  if(!Number.isFinite(d)||d<.01)return false;
  out.divideScalar(d);
  return true;
}

// Limit rotation about the shortest arc; never wrap a raised limb behind its pivot.
function aim(dir,gain,limit,out){
  const angle=Math.acos(Math.max(-1,Math.min(1,-dir.y)));
  out.setFromUnitVectors(down,dir);
  if(angle>1e-6)out.slerp(identity,1-Math.min(gain,limit/angle));
}
const identity=new Quaternion();

export class LegFilter {
  legs={left:joint(),right:joint()};
  reset(){
    for(const leg of Object.values(this.legs)){
      leg.hold=leg.ankleHold=0;leg.w=0;leg.seen=false;leg.q.identity();leg.qe.identity();
    }
  }
  update(image,world,settings,dt){
    const s=settings.legs,mirror=settings.tracking.mirror;
    if(!s?.enabled){
      if(this.legs.left.w||this.legs.right.w)this.reset();
      return undefined;
    }
    const adaptive=settings.tracking.adaptive;
    const min=settings.arms.minVisibility;
    for(const side of ['left','right']){
      const leg=this.legs[side],i=(side==='left')!==mirror?23:24;
      const ok=j=>visible(image?.[j],min);
      leg.seen=!!(ok(i)&&ok(i+2)&&segment(world?.[i],world?.[i+2],mirror,thigh));
      if(!leg.seen&&adaptive&&leg.hold>dt){leg.hold-=dt;continue;}
      leg.hold=leg.seen&&adaptive ? .09 : 0;
      if(leg.seen){
        aim(thigh,s.sensitivity,2.3,hipQ);
        // Keep the thigh usable if the camera crops just the ankles.
        if(ok(i+4)&&segment(world[i+2],world[i+4],mirror,shin)){
          shin.applyQuaternion(kneeQ.setFromUnitVectors(thigh,down));
          aim(shin,s.sensitivity,2.45,kneeQ);
          leg.ankleHold=adaptive ? .09 : 0;
        }else if(adaptive&&leg.ankleHold>dt){
          leg.ankleHold-=dt;kneeQ.copy(leg.qe);
        }else{leg.ankleHold=0;kneeQ.identity();}
        const k=leg.w<.001?1:limbResponse(s.smoothing,dt,leg,hipQ,kneeQ,adaptive);
        leg.q.slerp(hipQ,k);leg.qe.slerp(kneeQ,k);
      }
      leg.w+=((leg.seen?1:0)-leg.w)*(1-Math.exp(-dt*(leg.seen?22:10)));
      if(!leg.seen&&leg.w<.001)leg.w=0;
    }
    return this.legs;
  }
}
