// Profile only controls that affect motion. Camera/mic devices, preview, scene,
// accessibility, launch state and OBS configuration belong to the installation.
const fields = {
  tracking: ['headEnabled','torsoEnabled','headSensitivity','tiltAmount','smoothing','torsoSensitivity',
    'torsoSmoothing','mirror','pitchInvert','bodyFollow','lean','blinkThreshold','winks',
    'autoBlink','detectBlinks','maxSpeed','returnAfter','neutral','adaptive'],
  arms: ['enabled','sensitivity','quality','aim','screenLock','depthEnabled','handDepth','depth','handTwist',
    'twistAmount','twistOffset','smoothing','minVisibility'],
  legs: ['enabled','sensitivity','smoothing'],
  perf: ['bodyEvery'],
  model: ['elbows','elbowRow','cpmFace','cpmFaceY','cpmFaceZ','cpmFaceScale'],
  animation: ['elbowBend','idleSway','breathing','talkBob'],
  audio: ['source','faceQuiet','faceLoud','gain','quietDb','loudDb','holdMs','mouthOff'],
  cpmMotion: ['enabled','idle','gain','jawGain','invertX','invertY','paint',
    'eyeGap','eyeY','eyeWidth','eyeHeight','mouthY','mouthWidth'],
};

// PNGs use normalized pixels, not the encoding or name; CPM uses the complete model.
export async function contentId(kind,bytes){
  if(globalThis.crypto?.subtle){
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    return kind+':'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
  }
  // Non-secure LAN preview: a local fingerprint, not used for authentication.
  let a=2166136261,b=5381;
  for(const x of bytes){a=Math.imul(a^x,16777619);b=Math.imul(b,33)^x;}
  return kind+':local:'+bytes.length+':'+(a>>>0)+':'+(b>>>0);
}

export async function identifySkin(skin){
  skin.trackingId??=await contentId('png',skin.data.data);
  return skin;
}

function capture(s){
  const snapshot={};
  for(const [group,keys] of Object.entries(fields)){
    const row=snapshot[group]={};
    for(const key of keys)row[key]=s[group][key];
  }
  snapshot.tracking.neutral={...s.tracking.neutral};
  return snapshot;
}

export function rememberTracking(s,id){
  const entry=s.trackingProfiles?.entries?.[id];
  if(entry)entry.values=capture(s);
}

export function activateTracking(s,model,skin){
  const id=(model||skin).trackingId;
  // Freeze the pre-upgrade settings once. A new avatar never inherits the
  // immediately preceding avatar's changes, including its neutral pose.
  const bank=s.trackingProfiles??={seed:capture(s),entries:{}};
  const entry=bank.entries[id]??={};
  if(model&&!entry.cpmKey){
    const legacy='file:'+model.name;
    const used=Object.values(bank.entries).some(p=>p.cpmKey===legacy);
    entry.cpmKey=used?'content:'+id:legacy;
  }
  if(!model&&skin.label)entry.label=skin.label;
  const saved=entry.values||bank.seed;
  // Mutate the original objects: lil-gui and the body checkboxes reference them.
  for(const [group,keys] of Object.entries(fields)){
    for(const key of keys){
      const value=saved[group]?.[key]??bank.seed[group]?.[key];
      if(value==null||typeof value!==typeof s[group][key])continue;
      s[group][key]=key==='neutral'?{...value}:value;
    }
  }
  entry.values=capture(s);
  return {id,label:model?.name||entry.label||'Skin PNG'};
}
