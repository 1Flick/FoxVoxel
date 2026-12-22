// Time-based low-pass. Slow down at the noise floor and catch up on deliberate
// movement, without imposing a dead zone or changing the final pose.
export function response(smoothing,dt,error,range,adaptive){
  const s=Math.min(.97,Math.max(0,smoothing));
  if(!s)return 1;
  let speed=1;
  if(adaptive){
    const t=Math.max(0,Math.min(1,(Math.abs(error)/range-.10)/.90));
    speed=.46+1.84*t*t*(3-2*t);
  }
  return 1-Math.pow(s,Math.max(0,dt)*30*speed+.0001);
}

// Angular distance without acos, invariant to quaternion sign.
export function limbResponse(s,dt,limb,upper,lower,adaptive){
  const cos=Math.min(Math.abs(limb.q.dot(upper)),Math.abs(limb.qe.dot(lower)));
  return response(s,dt,Math.sqrt(Math.max(0,8*(1-cos))),.22,adaptive);
}

