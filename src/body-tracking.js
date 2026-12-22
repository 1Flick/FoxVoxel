import {response} from './motion-filter.mjs';
import { LegFilter } from './legs.js';

// Separate the webcam channels before manual poses are blended. Never mutate
// the PoseFilter's held values; turning a checkbox back on must not reset it.
export class BodyTracking {
  legFilter=new LegFilter();
  shoulderHold=0;
  yaw=0;
  roll=0;
  apply(pose,settings,image,world,dt,aspect){
    const t=settings.tracking, head=t.headEnabled!==false;
    const out={...pose};
    out.legs=this.legFilter.update(image,world,settings,dt);
    if(!head)out.headYaw=out.headPitch=out.headRoll=0;
    if(!settings.arms.enabled)out.arms=undefined;
    if(t.torsoEnabled===false){
      this.shoulderHold=this.yaw=this.roll=0;
      out.lean=out.torsoYaw=out.torsoRoll=0;
      return out;
    }
    // Existing face-based follow remains a fallback when shoulders leave view.
    let yaw=(pose.bodyYaw??out.headYaw)*t.bodyFollow;
    let roll=(pose.bodyLean??pose.lean)+(pose.bodyRoll??out.headRoll)*.15*t.bodyFollow;
    let shoulders=false;
    const l=image?.[11],r=image?.[12];
    const visible=p=>p&&p.visibility>=settings.arms.minVisibility&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;
    if(visible(l)&&visible(r)){
      const dx=(l.x-r.x)*(Number.isFinite(aspect)&&aspect>0?aspect:4/3);
      if(Math.abs(dx)>.045){
        shoulders=true;
        const mirror=t.mirror?-1:1;
        const tilt=Math.atan((r.y-l.y)/dx)*mirror;
        roll=tilt*t.lean;
        const a=world?.[11],b=world?.[12];
        if(a&&b&&Math.abs(a.x-b.x)>.04&&Number.isFinite(a.z-b.z)){
          const turn=mirror*Math.atan((a.z-b.z)/(a.x-b.x));
          yaw=turn*.85;
        }
      }
    }
    const gain=t.torsoSensitivity??1;
    yaw=Math.max(-.95,Math.min(.95,yaw*gain));
    roll=Math.max(-.65,Math.min(.65,roll*gain));
    // Keep shoulder pose through a brief occlusion before using the face fallback.
    this.shoulderHold=shoulders&&t.adaptive ? .10 : Math.max(0,this.shoulderHold-dt);
    if(shoulders||!this.shoulderHold||!t.adaptive){
      const gainFor=d=>response(t.torsoSmoothing??.72,dt,d,.12,t.adaptive);
      this.yaw+=(yaw-this.yaw)*gainFor(yaw-this.yaw);
      this.roll+=(roll-this.roll)*gainFor(roll-this.roll);
    }
    out.torsoYaw=this.yaw;out.torsoRoll=this.roll;
    out.lean=this.roll;
    return out;
  }
}
