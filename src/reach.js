import {Vector3} from 'three';

const valid=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const inside=p=>valid(p)&&p.x>=-.04&&p.x<=1.04&&p.y>=-.04&&p.y<=1.04;
const dist=(a,b,r)=>Math.hypot((a.x-b.x)*r,a.y-b.y);
const ramp=(lo,hi,x)=>{
  const t=Math.max(0,Math.min(1,(x-lo)/(hi-lo)));
  return t*t*(3-2*t);
};

// Match in the original unmirrored frame. Handedness labels are unreliable
// when the palm faces away. A hand may belong to only one shoulder.
export function matchPalms(image,world,hands,aspect,min){
  const a=image?.[11],b=image?.[12];
  if(!hands?.length||!valid(a)||!valid(b)||Math.min(a.visibility,b.visibility)<.35)return null;
  const shoulderWidth=dist(a,b,aspect);
  if(shoulderWidth<.095)return null;
  // A turned torso shortens the projected shoulder span, not the palm.
  const l=world?.[11],r=world?.[12];
  const turn=l&&r?Math.atan2(Math.abs(l.z-r.z),Math.abs(l.x-r.x)):0;
  const span=shoulderWidth/Math.max(.65,Math.cos(turn)||1);
  const candidates=[];
  for(const h of hands){
    if(!inside(h?.[0])||!valid(h[5])||!valid(h[9])||!valid(h[17]))continue;
    // Knuckle width and wrist-to-MCP length both exclude extended fingers.
    const size=Math.max(dist(h[5],h[17],aspect),.82*dist(h[0],h[9],aspect));
    const ratio=size/span;
    if(ratio<.07||ratio>1.65)continue;
    const cost=[11,12].map(i=>{
      const wrist=image[i+4],shoulder=image[i];
      const d=dist(h[0],shoulder,aspect)/span;
      const reliability=inside(wrist)?ramp(.12,min,wrist.visibility??0):0;
      const dw=reliability?dist(h[0],wrist,aspect)/span:d;
      return d*(1-.72*reliability)+dw*.72*reliability;
    });
    candidates.push({p:h[0],ratio,cost});
  }
  if(!candidates.length)return null;
  const [one,two]=candidates;
  const pair=two?one.cost[0]+two.cost[1]<=one.cost[1]+two.cost[0]:one.cost[0]<=one.cost[1];
  const result={};
  for(const i of [11,12]){
    const hand=(i===11)===pair?one:two;
    if(!hand||hand.cost[i-11]>1.65)continue;
    const shoulder=image[i],p=hand.p;
    if(shoulder.visibility<min||!inside(shoulder))continue;
    const weight=ramp(.25,.47,hand.ratio);
    if(weight<.01)continue;
    // A closer wrist is displaced radially by perspective. Undo part of
    // that displacement before using it as a direction in shoulder space.
    const scale=Math.max(.4,Math.min(1,.22/hand.ratio));
    result[i]={p,weight,x:((p.x-.5)*scale+.5-shoulder.x)*aspect/span,
      y:(shoulder.y-.5-(p.y-.5)*scale)/span,z:.8+.65*weight,mode:'palm'};
  }
  // Pose sometimes assigns the one foreground hand to BOTH wrists.
  if(!two&&inside(image[15])&&inside(image[16])&&dist(image[15],image[16],aspect)<span*.32){
    const owner=pair?11:12;
    if(result[owner]?.weight>.55)result[23-owner]={duplicate:true};
  }
  return result;
}

// A reliable shoulder and wrist can still define a reach if the elbow is
// hidden. Require positive depth evidence; do not raise an out-of-frame arm.
export function wristReach(image,world,src,min,aspect){
  const a=image?.[src.shoulder],b=image?.[src.wrist];
  const u=world?.[src.shoulder],v=world?.[src.wrist];
  if(!inside(a)||!inside(b)||!(a.visibility>=min&&b.visibility>=Math.max(.25,min*.5)))return null;
  const dz=u&&v?u.z-v.z:0;
  if(!(dz>.18)||!Number.isFinite(dz+u.x+u.y+v.x+v.y))return null;
  const x=v.x-u.x,y=u.y-v.y;
  if(dz<Math.hypot(x,y)*.65||dist(a,b,aspect)>1.15)return null;
  return {p:b,x,y,z:dz,weight:1,mode:'wrist'};
}

const axis=new Vector3(),bend=new Vector3(),target=new Vector3();
export function applyReach(aim,upper,fore,mirror,depth,blend){
  axis.set(aim.x*(mirror?-1:1),aim.y,aim.z*(depth/.6)).normalize();
  if(!upper){
    fore.lerp(axis,blend).normalize();
    return;
  }
  // Bend slightly down and out instead of letting a noisy elbow flip the
  // forearm behind the head. Both segments have the same length.
  bend.set(axis.x<0 ? .12 : -.12,-1,0);
  bend.addScaledVector(axis,-bend.dot(axis)).normalize();
  const amount=.36-.19*aim.weight;
  upper.lerp(target.copy(axis).addScaledVector(bend,amount).normalize(),blend).normalize();
  fore.lerp(target.copy(axis).addScaledVector(bend,-amount).normalize(),blend).normalize();
}

