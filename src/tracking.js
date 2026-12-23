// Webcam + MediaPipe Face Landmarker -> raw head pose & expression values.
import { FaceLandmarker, HandLandmarker, PoseLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import {external,openFace,submitNative} from './native-face.mjs';
import {backend,quality as modelQuality,readMode,saveMode} from './tracking-bench.mjs';
import {response} from './motion-filter.mjs';
import * as THREE from 'three';

// Offline app: the models (models/*.task, bundled by `npm run models`) and the engine come
// from the app itself, never from the internet.
const FACE_MODEL = '/models/face_landmarker.task';
const POSE_MODEL = (q) => `/models/pose_landmarker_${q}.task`;
const WASM = '/vendor/@mediapipe/tasks-vision/wasm';

/**
 * The tracking engine (~10 MB of WebAssembly), downloaded once per page and shared. Without this
 * every tracker (face, body, a CPU fallback, each change of body-tracker quality) fetches it
 * again, and private windows and phones often don't cache a file this big, so each fetch
 * is a full download.
 */
async function shareWasm(fileset) {
  if (typeof fileset?.wasmBinaryPath !== 'string' || fileset.wasmBinaryPath.startsWith('blob:')) return fileset;
  try {
    const res = await fetch(fileset.wasmBinaryPath);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = new Blob([await res.arrayBuffer()], { type: 'application/wasm' });
    return { ...fileset, wasmBinaryPath: URL.createObjectURL(blob) };
  } catch (e) {
    console.warn('Could not preload the tracking engine; each tracker will load it', e);
    return fileset;
  }
}

export class FaceTracker {
  constructor(video) {
    this.video = video;
    this.mode = 'classic';
    this.landmarker = null;
    this.stream = null;
    this.lastVideoTime = -1;
    this.raw = null;          // latest measurement
    this.landmarks = null;    // latest face landmarks (normalised image coords)
    this.lastLandmarks = null;
    this.seq = 0;             // increments for every processed video frame
    this.bodyEvery = 1;       // run the body tracker every Nth frame
    this.faceMs = 0; this.poseMs = 0;   // smoothed cost of each tracker, milliseconds
    this.pose = null;         // body pose landmarker (arms), created on demand
    this.poseQuality = null;
    this.handTask=null;this.hands=[];this.handAt=0;
    this.poseImage = null;    // latest pose landmarks, normalised image coords (+ visibility)
    this.poseWorld = null;    // latest pose landmarks, metres, hip-centred
    this.lastSeen = 0;
    this.fps = 0;
    this._frames = 0; this._fpsT = performance.now();
    this._m = new THREE.Matrix4();
    this._e = new THREE.Euler();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  async init() {
    this.fileset=await shareWasm(await FilesetResolver.forVisionTasks(WASM));
    this.mode=readMode();
    try{await this.loadFace()}
    catch(e){
      if(this.mode==='classic')throw e;
      this.lastEngineError={id:this.mode,reason:e.message};
      this.mode='classic';saveMode(this.mode);
      await this.loadFace();
    }
  }

  async prepare(mode,config) {
    const next=new FaceTracker(this.video);
    next.fileset=this.fileset;
    next.mode=mode;next.expectedHands=config.hands;
    try {
      await next.loadFace();
      await next.setPose(config.pose);
      await next.setHands(config.hands);
      if(config.hands&&!next.handTask)throw Error('Hand tracker unavailable');
      return next;
    }catch(e){next.disposeTasks();throw e}
  }

  disposeTasks(){
    this.handRequest=this.poseRequest=null;
    for(const key of ['landmarker','pose','handTask']){
      try{this[key]?.close()}catch{}
      this[key]=null;
    }
    this.poseQuality=null;
  }

  adopt(next){
    this.disposeTasks();
    for(const key of ['landmarker','pose','handTask','poseQuality','mode'])this[key]=next[key];
    this.raw=this.landmarks=this.lastLandmarks=this.poseImage=this.poseWorld=null;
    this.hands=[];this.handAt=this._poseTick=0;
    this._frames=0;this._fpsT=performance.now();
  }

  async loadFace(){
    if(external(this.mode)){
      this.landmarker=await openFace(this.mode);
      return;
    }
    const fileset=this.fileset;
    const opts = (path, delegate) => ({
      baseOptions: { modelAssetPath: path, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.4,   // a bit lower than default: keeps tracking at wider angles
      minTrackingConfidence: 0.4,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
    const model = FACE_MODEL;
    const forced=backend(this.mode);
    if(forced){
      this.landmarker=await FaceLandmarker.createFromOptions(fileset,opts(model,forced));
      return;
    }
    try {
      this.landmarker = await FaceLandmarker.createFromOptions(fileset, opts(model, 'GPU'));
    } catch (e) {
      console.warn('GPU delegate failed, using CPU', e);
      this.landmarker = await FaceLandmarker.createFromOptions(fileset, opts(model, 'CPU'));
    }
  }

  // Independent palm detector. Its Z origin is the wrist, not the torso;
  // use the projected palm width instead of mixing incompatible Z values.
  async setHands(enabled) {
    if (!enabled) {
      this.handRequest=null;
      this.handTask?.close();
      this.handTask=null;this.hands=[];this.handAt=0;
      return;
    }
    if(this.handTask||this.handRequest)return;
    const token=this.handRequest={};
    const create=delegate=>HandLandmarker.createFromOptions(this.fileset,{
      baseOptions:{modelAssetPath:'/models/hand_landmarker.task',delegate},
      runningMode:'VIDEO',numHands:2,minHandDetectionConfidence:.3,
      minHandPresenceConfidence:.32,minTrackingConfidence:.4
    });
    let task;
    try{
      try{task=await create(backend(this.mode)||'GPU');}
      catch(e){
        if(token!==this.handRequest)return;
        if(backend(this.mode))throw e;
        task=await create('CPU');
      }
      if(token===this.handRequest)this.handTask=task;
      else task.close();
    }catch(e){
      if(token===this.handRequest){
        this.handRequest=null;
        console.warn('Detector de mãos indisponível. Usando os pulsos do rastreador corporal.',e);
      }
    }
  }

  detectHands(frame,ts) {
    if(!this.handTask||ts-this.handAt<38)return;
    this.handAt=ts;
    try{
      const result=this.handTask.detectForVideo(frame,ts);
      this.hands=result.landmarks;
    }catch(e){
      console.warn('Falha na leitura da mão. Mantendo o rastreamento corporal.',e);
      this.setHands(false);
    }
  }


  /** Turn body/arm tracking on (quality: 'lite' | 'full') or off (null). */
  async setPose(quality) {
    quality=modelQuality(this.mode,quality);
    if (quality === this.poseQuality) return;
    const request=this.poseRequest={};
    this.pose?.close();
    this.pose = null;
    this.poseQuality = quality;
    this.poseImage = this.poseWorld = null;
    if (!quality) return;
    const model = POSE_MODEL(quality);
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: model, delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    let pose;
    try { pose = await PoseLandmarker.createFromOptions(this.fileset, opts(backend(this.mode)||'GPU')); }
    catch (e) {
      if(request!==this.poseRequest)return;
      if(backend(this.mode)){this.poseQuality=null;throw e}
      console.warn('Pose GPU delegate failed, using CPU',e);
      try {pose=await PoseLandmarker.createFromOptions(this.fileset,opts('CPU'));}
      catch(err){
        if(request!==this.poseRequest)return;
        this.poseQuality=null;throw err;
      }
    }
    // A -> B -> A may finish out of order, even at identical quality.
    if(request===this.poseRequest)this.pose=pose;else pose.close();
  }

  /** opts: { fps: 30 | 60, res: '480p' | '720p' } */
  async start(deviceId, opts = {}) {
    this.stop();
    const [w, h] = opts.res === '720p' ? [1280, 720] : [640, 480];
    const open = id => navigator.mediaDevices.getUserMedia({
      video: {
        ...(id ? { deviceId: { exact: id } } : { facingMode: 'user' }),
        width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: opts.fps || 30 },
      },
      audio: false,
    });
    let recovered = false;
    try {
      this.stream = await open(deviceId);
    } catch (err) {
      // Device IDs are profile-specific. A migrated browser ID can be invalid in Electron.
      const unavailable = err.name === 'NotFoundError' ||
        (err.name === 'OverconstrainedError' && (!err.constraint || err.constraint === 'deviceId'));
      if (!deviceId || !unavailable) throw err;
      this.stream = await open('');
      recovered = true;
    }
    try {
      this.video.srcObject = this.stream;
      await this.video.play();
    } catch (err) {
      this.stop();
      throw err;
    }
    // Windows (or another app) can switch the camera off under us, e.g. when a fullscreen
    // game takes over. Report it so the app can reconnect. (Our own stop() doesn't fire this.)
    const stream = this.stream;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (this.stream === stream) this.onEnded?.(); });
    // Browsers may pause a video nobody can see; the tracker still needs its frames.
    this.video.onpause = () => { if (this.stream === stream) this.video.play().catch(() => {}); };
    this._frames = 0; this._fpsT = performance.now();
    this.camFps = this.cameraInfo?.fps || 30;
    return recovered;
  }

  stop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.video.srcObject = null;
    this.hands=[];this.handAt=0;
    this.raw = null;
    this.landmarks = this.lastLandmarks = null;
    this.poseImage = this.poseWorld = null;
  }

  get running() { return !!this.stream; }

  /** What the webcam actually delivers (it may ignore what we asked for). */
  get cameraInfo() {
    const s = this.stream?.getVideoTracks()[0]?.getSettings();
    return s ? { fps: s.frameRate, width: s.width, height: s.height } : null;
  }

  static async cameras() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput');
  }

  /** The current webcam frame, drawn at its real size into this.frame (a canvas). */
  copyFrame(v) {
    const w = v.videoWidth, h = v.videoHeight;
    const c = (this.frame ||= document.createElement('canvas'));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this.frameCtx = null; }
    (this.frameCtx ||= c.getContext('2d', { alpha: false })).drawImage(v, 0, 0, w, h);
    return c;
  }

  /** Call often (timer ticks and drawn frames). Returns true when a new measurement arrived. */
  poll() {
    const v = this.video;
    if (!this.landmarker || !this.stream || v.readyState < 2) return false;
    const t = performance.now();
    // Webcam frames so far. Chromium counts each one as it arrives, minimised or behind a game too
    // (requestVideoFrameCallback only fires as often as the page is drawn, which a game slows down).
    const n = v.getVideoPlaybackQuality?.().totalVideoFrames;
    if (n) {
      // Unchanged for half a second: maybe a browser that only counts frames it draws (a hidden tab). Track anyway.
      if (n === this.frameCount && t - this.lastPollAt < 500) return false;
      this.frameCount = n;
    } else {
      // No counter. currentTime moves between webcam frames too, so it can't tell a new frame from a timer tick:
      // track at most about once per camera frame, or a fast timer tracks each frame two or three times.
      if (v.currentTime === this.lastVideoTime || t - this.lastPollAt < 750 / this.camFps) return false;
      this.lastVideoTime = v.currentTime;
    }
    this.lastPollAt = t;
    const ts = performance.now();
    // Track a copy of the frame on a canvas, and show that same canvas as the preview, so the
    // outline always lines up with what was tracked (phones can lay out or rotate the <video>
    // element differently from the frames it delivers).
    const frame = this.copyFrame(v);
    const run=this.trial;
    const task=run?.candidate||this;
    let res;
    try{
      const native=task.landmarker.native;
      if(native)submitNative(this,task,run,frame,ts);
      else res=task.landmarker.detectForVideo(frame, ts);
      const tFace = performance.now();
      this._poseTick = (this._poseTick || 0) + 1;
      if (task.pose && this._poseTick >= this.bodyEvery) {
        this._poseTick = 0;
        const pr = task.pose.detectForVideo(frame, ts);
        this.poseImage = pr.landmarks?.[0] ?? null;
        this.poseWorld = pr.worldLandmarks?.[0] ?? null;
        if(this.poseImage)task.detectHands(frame,ts);else task.hands=[];
        this.hands=task.hands;
        if(run&&task!==this&&task.expectedHands&&!task.handTask)throw Error('Hand tracker lost');
        this.poseMs += (performance.now() - tFace - this.poseMs) * 0.1;
      }
      if(native)return true;
      run?.frame(performance.now()-ts,!!res.facialTransformationMatrixes?.length,!!this.poseImage);
      this.faceMs += (tFace - ts - this.faceMs) * 0.1;
    }catch(e){
      if(!run)throw e;
      run.error=e;this.trial=null;return false;
    }
    this._frames++;
    const now = performance.now();
    if (now - this._fpsT > 1000) { this.fps = (this._frames * 1000) / (now - this._fpsT); this._frames = 0; this._fpsT = now; }

    this.seq++;
    this.landmarks = res.faceLandmarks?.[0] ?? null;
    if (this.landmarks) this.lastLandmarks = this.landmarks;
    if (!res.facialTransformationMatrixes?.length) { this.raw = null; return true; }
    this._m.fromArray(res.facialTransformationMatrixes[0].data);
    this._m.decompose(this._p, this._q, this._s);
    this._e.setFromQuaternion(this._q, 'YXZ');
    const bs = {};
    for (const c of res.faceBlendshapes?.[0]?.categories ?? []) bs[c.categoryName] = c.score;
    const b = (name) => bs[name] ?? 0;
    this.raw = {
      yaw: this._e.y, pitch: this._e.x, roll: this._e.z,
      x: this._p.x, y: this._p.y, z: this._p.z,            // centimetres-ish, camera space
      blinkL: bs.eyeBlinkLeft ?? 0, blinkR: bs.eyeBlinkRight ?? 0,  // subject's own left/right
      jaw: bs.jawOpen ?? 0,
      // For the designed face (facerig.js). + = towards the subject's own left / up / raised / smiling.
      gazeX: (b('eyeLookOutLeft') + b('eyeLookInRight') - b('eyeLookInLeft') - b('eyeLookOutRight')) / 2,
      gazeY: (b('eyeLookUpLeft') + b('eyeLookUpRight') - b('eyeLookDownLeft') - b('eyeLookDownRight')) / 2,
      // The same for each eye alone (accessibility: one-eye tracking).
      gazeLX: b('eyeLookOutLeft') - b('eyeLookInLeft'), gazeLY: b('eyeLookUpLeft') - b('eyeLookDownLeft'),
      gazeRX: b('eyeLookInRight') - b('eyeLookOutRight'), gazeRY: b('eyeLookUpRight') - b('eyeLookDownRight'),
      browL: (b('browInnerUp') + b('browOuterUpLeft')) / 2 - b('browDownLeft'),
      browR: (b('browInnerUp') + b('browOuterUpRight')) / 2 - b('browDownRight'),
      smile: (b('mouthSmileLeft') + b('mouthSmileRight') - b('mouthFrownLeft') - b('mouthFrownRight')) / 2,
    };
    this.lastSeen = now;
    return true;
  }
}

// Designed-face values (pose.expr), in avatar space: gx + = towards the viewer's right, gy + = up,
// brows + = raised, smile + = smiling (- = frowning), lids 0 = open .. 1 = shut. L / R = the avatar's own eyes.
const NO_EXPR = { gx: 0, gy: 0, browL: 0, browR: 0, smile: 0, lidL: 0, lidR: 0 };

/**
 * For someone with one eye: v (a measurement or the calibrated neutral) with both eyes read from
 * that one. eye: 'left' | 'right' (your own) | '' for both. The other eye is ignored.
 */
function eyeValues(v, eye) {
  if (eye !== 'left' && eye !== 'right') return v;
  const e = eye === 'left' ? 'L' : 'R';
  // ?? : a calibration saved before one-eye tracking only has the two-eye gaze.
  return { ...v, blinkL: v[`blink${e}`], blinkR: v[`blink${e}`], gazeX: v[`gaze${e}X`] ?? v.gazeX, gazeY: v[`gaze${e}Y`] ?? v.gazeY };
}

/** Turns raw tracker output into a smoothed avatar pose. */
export class PoseFilter {
  constructor() {
    this.pose = { headYaw: 0, headPitch: 0, headRoll: 0, lean: 0, blinkL: false, blinkR: false, mouthLevel: 0, talk: 0, t: 0, lost: false, expr: { ...NO_EXPR } };
    this.reset();
  }

  /** Forget the held pose (e.g. when the webcam is switched off). */
  reset() {
    this.held = null;       // last good target pose, kept while the face is lost
    this.lostSince = 0;
    this.lastRaw = null; this.lastRawT = 0; this.suspect = 0; this.rejected = false; this.lastSeq = -1;
  }

  update(raw, settings, dt, now, seq = 0) {
    const tr = settings.tracking;
    const p = this.pose;
    p.t += dt;

    // At extreme angles MediaPipe sometimes returns one or two wildly wrong poses
    // just before losing the face. Ignore sudden jumps unless they persist.
    if (raw && seq !== this.lastSeq) {
      this.lastSeq = seq;
      const prev = this.lastRaw;
      const jump = prev && now - this.lastRawT < 400 &&
        Math.max(Math.abs(raw.yaw - prev.yaw), Math.abs(raw.pitch - prev.pitch), Math.abs(raw.roll - prev.roll)) > 0.6;
      if (jump && this.suspect < 3) { this.suspect++; this.rejected = true; }
      else { this.suspect = 0; this.rejected = false; this.lastRaw = raw; this.lastRawT = now; }
    }
    const eye = settings.accessibility?.oneEye;
    // Hold the previous expression during isolated rejected pose jumps.
    const measure=raw && this.rejected && tr.adaptive ? this.lastRaw : raw;
    const good=measure && (!this.rejected||tr.adaptive) ? eyeValues(measure,eye) : null;

    let target, returning = false, exprTarget = NO_EXPR;
    if (good) {
      const n = eyeValues(tr.neutral, eye), k = tr.headSensitivity, m = tr.mirror ? -1 : 1;
      const clamp = (v, a) => Math.max(-a, Math.min(a, v));
      target = {
        headYaw: clamp((good.yaw - n.yaw) * k * m, 1.3),
        headPitch: clamp((good.pitch - n.pitch) * k * (tr.pitchInvert ? -1 : 1), 0.9),
        headRoll: clamp((good.roll - n.roll) * k * (tr.tiltAmount ?? 1) * m, 0.8),
        lean: clamp(-(good.x - n.x) * 0.012 * tr.lean * m, 0.35),
      };
      // Fallback for a cropped torso, before head gain or head smoothing.
      target.bodyYaw=clamp((good.yaw-n.yaw)*m,1.3);
      target.bodyRoll=clamp((good.roll-n.roll)*m,.8);
      this.held = target;
      this.lostSince = 0;
      p.lost = false;
      // Blinks: snap, no smoothing. Mirror swaps which avatar eye responds.
      const th = tr.blinkThreshold;
      const release=tr.adaptive?Math.min(.055,th*.25):0;
      const closed=(value,wasClosed)=>value>th-(wasClosed?release:0);
      let L=closed(good.blinkL,tr.mirror?p.blinkR:p.blinkL);
      let R=closed(good.blinkR,tr.mirror?p.blinkL:p.blinkR);
      if (!tr.winks) L=R=closed((good.blinkL+good.blinkR)/2,p.blinkL&&p.blinkR);
      if (tr.mirror) [L, R] = [R, L];
      p.blinkL = L && tr.detectBlinks; p.blinkR = R && tr.detectBlinks;
      // Designed face: relative to the calibrated face, scaled so a clear expression reaches about 1.
      const c = (v) => clamp(v, 1);
      // Eyelids: open at rest (calibrated, else just under the threshold), shut at the blink threshold.
      const lid = (v, rest) => {
        const open = Math.min(th - 0.05, Math.max(th - 0.25, rest == null ? th - 0.15 : rest + 0.05));
        return tr.detectBlinks ? Math.max(0, Math.min(1, (v - open) / (th - open))) : 0;
      };
      let lidL = lid(good.blinkL, n.blinkL), lidR = lid(good.blinkR, n.blinkR);
      if (!tr.winks) lidL = lidR = (lidL + lidR) / 2;
      let browL = c((good.browL - (n.browL || 0)) * 2.5), browR = c((good.browR - (n.browR || 0)) * 2.5);
      if (tr.mirror) { [lidL, lidR] = [lidR, lidL]; [browL, browR] = [browR, browL]; }
      exprTarget = {
        gx: c((good.gazeX - (n.gazeX || 0)) * 2 * m), gy: c((good.gazeY - (n.gazeY || 0)) * 2),
        smile: c((good.smile - (n.smile || 0)) * 2), browL, browR, lidL, lidR,
      };
    } else {
      // Face lost: stay where we were (optionally drift back to centre after a while).
      if (!this.lostSince) this.lostSince = now;
      p.lost = !!this.held;
      p.blinkL = p.blinkR = false;
      const ret = tr.returnAfter;
      if (this.held && (ret <= 0 || now - this.lostSince < ret * 1000)) target = this.held;
      else { target = { headYaw: 0, headPitch: 0, headRoll: 0, lean: 0 }; returning = !!this.held; }
    }

    // Frame-rate independent exponential smoothing, plus a turn-speed limit
    // so the head can never snap across in a single frame.
    p.bodyYaw=target.bodyYaw??0;p.bodyRoll=target.bodyRoll??0;p.bodyLean=target.lean;
    const maxStep = tr.maxSpeed * dt;
    for (const key of ['headYaw', 'headPitch', 'headRoll', 'lean']) {
      const delta=target[key]-p[key];
      const a=response(tr.smoothing,dt,delta,.115,tr.adaptive&&!returning);
      const step=delta*a*(returning ? .2 : 1);
      const lim = key === 'lean' ? maxStep * 0.5 : maxStep;
      p[key] += Math.max(-lim, Math.min(lim, step));
    }
    const ke = 1 - Math.exp(-dt / 0.04);   // light smoothing: expressions should feel instant
    for (const key in NO_EXPR){
      const delta=exprTarget[key]-p.expr[key];
      const gaze=key==='gx'||key==='gy';
      const k=tr.adaptive&&gaze ? response(.44,dt,delta,.19,true) : ke;
      p.expr[key]+=delta*k;
    }
    // A wink must not inherit a closed lid from the preceding blink.
    if (p.blinkL !== p.blinkR) {
      const open = p.blinkL ? "lidR" : "lidL";
      p.expr[open] = Math.min(p.expr[open], 0.2);
    }
    return p;
  }
}
