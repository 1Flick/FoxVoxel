// Recording edits, kept pure so scripts/check-timeline.mjs can test them. A take is its recorded
// frames ({ t, ...packPose() }, t in seconds) and mono audio, placed on the timeline as clips:
// { in, out, at } = the source seconds in..out, starting at timeline second at. Motion and audio share
// the clips, so they can't drift apart. Later clips cover earlier ones where they overlap.

const EPS = 1e-6;
export const len = (c) => c.out - c.in;
export const duration = (clips) => clips.reduce((m, c) => Math.max(m, c.at + len(c)), 0);

/** The clip on top at timeline second t and the source second it plays there, or null (a gap). */
export function clipAt(clips, t) {
  for (let i = clips.length - 1; i >= 0; i--) {
    const c = clips[i];
    if (t >= c.at && t < c.at + len(c)) return { i, src: c.in + t - c.at };
  }
  return null;
}

/** Cut every clip that crosses t in two. */
export const split = (clips, t) => clips.flatMap((c) => t > c.at + EPS && t < c.at + len(c) - EPS
  ? [{ ...c, out: c.in + t - c.at }, { in: c.in + t - c.at, out: c.out, at: t }] : [c]);

/** Remove timeline seconds a..b and close the gap (everything after moves left). b may be Infinity. */
export function cut(clips, a, b) {
  const out = [];
  for (const c of clips) {
    const s = c.at, e = c.at + len(c);
    if (s < a) out.push({ ...c, out: c.in + Math.min(e, a) - s });
    if (e > b) { const from = Math.max(s, b); out.push({ in: c.in + from - s, out: c.out, at: from - (b - a) }); }
  }
  return out.filter((c) => len(c) > EPS);
}

/** Move clip i to start at timeline second at (not before 0). It goes on top of the others. */
export const move = (clips, i, at) => [...clips.filter((_, j) => j !== i), { ...clips[i], at: Math.max(0, at) }];

const lerp = (a, b, k) => a + (b - a) * k;
/** Blend two packed poses. The only arrays in a packed pose are quaternions: nlerp them the short way. */
function mix(a, b, k, key) {
  if (typeof a === 'number' && typeof b === 'number') return key === 'mouthLevel' ? a : lerp(a, b, k);   // mouth faces are steps
  if (Array.isArray(a) && Array.isArray(b)) {
    const s = a.reduce((d, v, i) => d + v * b[i], 0) < 0 ? -1 : 1;
    const q = a.map((v, i) => lerp(v, b[i] * s, k)), n = Math.hypot(...q) || 1;
    return q.map((v) => v / n);
  }
  if (a && b && typeof a === 'object') {
    const o = {};
    for (const key in a) o[key] = key in b ? mix(a[key], b[key], k, key) : a[key];
    return o;
  }
  return a;   // booleans (blinks) hold until the next frame
}

/** The recorded pose at source second t, between the frames either side. frames: sorted by t. */
export function sample(frames, t) {
  if (!frames.length) return null;
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (frames[m].t <= t) lo = m; else hi = m - 1; }
  const a = frames[lo], b = frames[lo + 1];
  if (!b || t <= a.t) return a;
  return { ...mix(a, b, (t - a.t) / (b.t - a.t)), t };
}

/**
 * The OBS overlay's live poses, played back like a short recording. They arrive unevenly (with a game running, tracking
 * a webcam frame keeps the control page busy ~30 ms, then two poses come at once), and drawing each as it lands made
 * the model stutter. So draw a little late, at the pace the poses were made, blending between the two either side.
 */
export class PoseBuffer {
  constructor() { this.frames = []; this.off = 0; this.delay = 0; }
  /** m: a packed pose with t, the control page's clock in seconds. now: this page's clock in seconds. */
  push(m, now) {
    const f = this.frames, off = now - m.t, last = f[f.length - 1];
    if (!last || Math.abs(off - this.off) > 1) { f.length = 0; this.off = off; this.delay = 0; }   // first, or another control page (another clock)
    else if (m.t <= last.t) return;   // late: the hosted site's live channel doesn't keep order
    this.off = Math.min(this.off, off);   // the quickest trip seen
    f.push(m);
    while (f[0].t < m.t - 1) f.shift();
    // Late enough that the next pose is usually in: the longest wait between poses in the last second, plus a little.
    // Grows at once (else the model halts), shrinks slowly (else it speeds up visibly).
    let gap = 0;
    for (let i = 1; i < f.length; i++) gap = Math.max(gap, f[i].t - f[i - 1].t);
    const want = Math.min(0.1, gap + 0.005);
    this.delay = want > this.delay ? want : this.delay + (want - this.delay) * 0.05;
  }
  /** The pose to draw at this page's time now (seconds), or null before any arrived. */
  at(now) { return this.frames.length ? sample(this.frames, now - this.off - this.delay) : null; }
}

/** The edited motion as frames in timeline time, fps a second (gaps left out). */
export function flatten(frames, clips, fps = 60) {
  const out = [], end = duration(clips);
  for (let n = 0; n / fps < end; n++) {
    const t = n / fps, hit = clipAt(clips, t);
    if (hit) out.push({ ...sample(frames, hit.src), t: +t.toFixed(4) });
  }
  return out;
}

/**
 * Emotes played while recording ({ t: source seconds, id }) placed on the edited timeline: each
 * one inside a clip, at its timeline time, sorted. Cut or trimmed away, it's gone; a moved clip takes it along.
 */
export function placeEmotes(emotes, clips) {
  const out = [];
  for (const c of clips) for (const e of emotes || []) if (e.t >= c.in && e.t < c.out) out.push({ at: c.at + e.t - c.in, id: e.id });
  return out.sort((a, b) => a.at - b.at);
}
/** Emotes from an imported file: { t, id } with a time and an emote id, in time order (anything else dropped). */
export const cleanEmotes = (list) => (Array.isArray(list) ? list : [])
  .filter((e) => e && Number.isFinite(e.t) && e.t >= 0 && typeof e.id === 'string' && e.id.length <= 64)
  .map((e) => ({ t: e.t, id: e.id })).sort((a, b) => a.t - b.t);

/** A frame from an imported file, keeping only what a packed pose has, with the right types (or null). */
export function cleanFrame(f) {
  if (!f || typeof f !== 'object' || !Number.isFinite(f.t)) return null;
  const num = (v) => (Number.isFinite(v) ? v : 0);
  const quat = (a) => (Array.isArray(a) && a.length === 4 && a.every(Number.isFinite) ? a : [0, 0, 0, 1]);
  const arm = (a) => a && typeof a === 'object' ? { q: quat(a.q), qe: quat(a.qe), w: num(a.w), seen: !!a.seen } : undefined;
  const expr = f.expr && typeof f.expr === 'object' ? Object.fromEntries(Object.entries(f.expr).filter(([, v]) => Number.isFinite(v))) : {};
  const gestures=f.gestures&&typeof f.gestures==='object'?Object.fromEntries(Object.entries(f.gestures)
    .filter(([k,a])=>/^\d+$/.test(k)&&Number.isFinite(a?.f)).map(([k,a])=>[k,{f:Math.max(0,Math.min(1,a.f)),loop:!!a.loop}])):undefined;
  return { t: f.t,cpmTime:num(f.cpmTime),gestureModel:typeof f.gestureModel==='string'?f.gestureModel:undefined,gestures,
    torsoYaw:num(f.torsoYaw),torsoRoll:num(f.torsoRoll),legs:f.legs&&{left:arm(f.legs.left),right:arm(f.legs.right)}, headYaw: num(f.headYaw), headPitch: num(f.headPitch), headRoll: num(f.headRoll), lean: num(f.lean),
    blinkL: !!f.blinkL, blinkR: !!f.blinkR, mouthLevel: [1, 2].includes(f.mouthLevel) ? f.mouthLevel : 0, talk: num(f.talk),
    arms: { left: arm(f.arms?.left), right: arm(f.arms?.right) }, expr };
}

/** The edited audio:the source samples each clip plays, at its place on the timeline (gaps silent). */
export function renderPCM(pcm, rate, clips) {
  const out = new Float32Array(Math.ceil(duration(clips) * rate));
  for (const c of clips) {
    const from = Math.round(c.in * rate), to = Math.min(pcm.length, Math.round(c.out * rate));
    if (to > from) out.set(pcm.subarray(from, Math.min(to, from + out.length - Math.round(c.at * rate))), Math.round(c.at * rate));
  }
  return out;
}

/** Mono float samples -> a 16-bit PCM WAV file. */
export function encodeWAV(pcm, rate) {
  const buf = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return buf;
}

// _t marks text for translation without loading i18n.js (the Node checks load this file on its own): pages show it through t().
const _t = (s) => s;
// Exported video sizes: '' records the window as it is; 'custom' uses the width and height typed in.
export const VIDEO_SIZES = [[_t('Window size'), ''], ['1280×720 (720p)', '1280x720'], ['1920×1080 (1080p)', '1920x1080'],
  ['2560×1440 (1440p)', '2560x1440'], ['3840×2160 (4K)', '3840x2160'], [_t('1080×1920 (vertical)'), '1080x1920'],
  [_t('1080×1080 (square)'), '1080x1080'], [_t('Custom…'), 'custom']];
export const MAX_VIDEO = 4096;
/**
 * The video size [w, h] for recording settings { size, width, height }, or null for the window's own size.
 * Even numbers between 64 and MAX_VIDEO: MP4 (H.264) needs even sizes, and GPUs top out around 4K-8K.
 */
export function videoSize({ size, width, height } = {}) {
  const m = size === 'custom' ? [0, width, height] : String(size || '').match(/^(\d+)x(\d+)$/);
  if (!m) return null;
  const even = (v) => Math.min(MAX_VIDEO, Math.max(64, 2 * Math.round((+v || 0) / 2)));
  return [even(m[1]), even(m[2])];
}
