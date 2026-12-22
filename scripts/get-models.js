const fs = require('fs');
const path = require('path');

const BASE = 'https://storage.googleapis.com/mediapipe-models';
const MODELS = {
  'hand_landmarker.task': BASE + '/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  'face_landmarker.task': `${BASE}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
  'pose_landmarker_lite.task': `${BASE}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,
  'pose_landmarker_full.task': `${BASE}/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task`,
};
const DIR = path.join(__dirname, '..', 'models');

const expected={
  "face_landmarker.task": "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
  "hand_landmarker.task": "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
  "pose_landmarker_full.task": "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1",
  "pose_landmarker_lite.task": "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a"
};
const sha = data=>require('node:crypto').createHash('sha256').update(data).digest('hex');
(async()=>{
 fs.mkdirSync(DIR,{recursive:true});
 for(const [name,url] of Object.entries(MODELS)){
   const file=path.join(DIR,name);
   const bytes=fs.existsSync(file)?fs.readFileSync(file):await fetch(url).then(async r=>{if(!r.ok) throw Error(name+' HTTP '+r.status);return Buffer.from(await r.arrayBuffer())});
   if(sha(bytes)!==expected[name]) throw Error('Unexpected model: '+name);
   if(!fs.existsSync(file))fs.writeFileSync(file,bytes,{flag:'wx'});
   console.log('Verified',name);
 }
})().catch(e=>{console.error(e);process.exitCode=1});
