// Built-in poses (wave, hands behind head, ...). While one is on it takes over the arms it uses,
// and maybe the face, blending in and out. It goes into the same pose stream as tracking, so
// OBS overlays show it too.
import * as THREE from 'three';

// _t marks text for translation without loading i18n.js (the Node checks load this file on its own): pages show it through t().
const _t = (s) => s;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
// Arm directions for the character's RIGHT arm, in torso space (x: towards the character's left,
// y: up, z: towards the camera); the left arm mirrors x. upper: shoulder -> elbow,
// fore: elbow -> wrist. A function gets the time in seconds, for moving poses.
// short: one word, for the touch-screen pose bar. face: { mouth: 0 | 1 | 2, eyesClosed: true } while the pose is on.
// headRoll: head tilt in radians, blended in with the pose (+ tilts towards the character's right).
// Your own poses (settings.poses.custom) are { id, label, arms: { left?, right?: { upper, fore } } },
// with [x, y, z] directions in the same torso space, saved by capturePose.
export const POSES = [
  { id: 'wave', short: _t('Wave'), label: _t('Wave hello'), key: '1', headRoll: -0.15,
    right: (t) => ({ upper: V(-1, 0.2, 0.3), fore: V(-0.15 - 0.45 * Math.sin(t * 9), 1, 0.2) }) },
  { id: 'behindHead', short: _t('Shocked'), label: _t('Hands behind head :O'), key: '2', both: true, face: { mouth: 2 },
    right: () => ({ upper: V(-0.55, 0.85, -0.2), fore: V(0.7, 0.5, -0.55) }) },
  { id: 'cheer', short: _t('Cheer'), label: _t('Hands up'), key: '3', both: true,
    right: () => ({ upper: V(-0.35, 1, 0.1), fore: V(-0.25, 1, 0.15) }) },
  { id: 'heart', short: _t('Heart'), label: _t('Heart hands'), key: '4', both: true,
    right: () => ({ upper: V(-0.6, -0.5, 0.6), fore: V(0.83, 0.1, 0.55) }) },
  { id: 'think', short: _t('Think'), label: _t('Thinking (hand on chin)'), key: '5',
    right: () => ({ upper: V(0.3, -0.5, 0.8), fore: V(3.9, 4.3, 1.9) }) },
  { id: 'facepalm', short: _t('Facepalm'), label: _t('Facepalm'), key: '6', face: { eyesClosed: true },
    right: () => ({ upper: V(0.2, 0.1, 1), fore: V(4.8, 5.6, 1.2) }) },
  { id: 'shrug', short: _t('Shrug'), label: _t('Shrug'), key: '7', both: true,
    right: () => ({ upper: V(-0.35, -1, 0.1), fore: V(-0.8, 0.35, 0.5) }) },
  { id: 'clap', short: _t('Clap'), label: _t('Clap'), key: '8', both: true,
    right: (t) => ({ upper: V(-0.1, -0.8, 0.6), fore: V(0.75 + 0.3 * Math.sin(t * 14), 0.1, 0.75) }) },
];

/**
 * A keydown -> pose hotkey in Electron accelerator form ('1', 'Ctrl+Shift+F', 'F13'), or null while
 * only modifiers are held. Letters and digits go by e.code, so Shift+1 is 'Shift+1', not '!'.
 */
export function hotkey(e) {
  const m = e.code.match(/^(?:Key([A-Z])|Digit(\d)|Numpad(\d)|(F\d+))$/);
  // shortcut: other keys go by the character they type (layout-dependent); fine for punctuation.
  const key = m ? m[1] || m[2] || (m[3] && `num${m[3]}`) || m[4] : e.key.length === 1 && e.key !== ' ' ? e.key.toUpperCase() : null;
  if (!key) return null;
  return [e.ctrlKey && 'Ctrl', e.shiftKey && 'Shift', e.altKey && 'Alt', e.metaKey && 'Super', key].filter(Boolean).join('+');
}
/**
 * Hotkeys with Ctrl, Alt or Win (or F13-F24, which no keyboard has) also work while another app is
 * focused, e.g. from a Stream Deck. Plain keys and Shift-only combos (a capital letter, '!') only work
 * in the app, so typing elsewhere is safe. electron/main.js has a copy of this test.
 */
export const isGlobalKey = (k) => /(^|\+)(Ctrl|Alt|Super)\+|(^|\+)F(1[3-9]|2[0-4])$/.test(k || '');

const DOWN = V(0, -1, 0);
const _u = V(0, 0, 0), _f = V(0, 0, 0), _x = V(0, 0, 0), _y = V(0, 0, 0), _z = V(0, 0, 0);
const _m = new THREE.Matrix4(), _inv = new THREE.Quaternion();

/**
 * Upper-arm rotation q and elbow rotation qe (as arms.js makes them) that point the arm along
 * upper, then the forearm along fore. Without elbows the one-piece arm points at the hand.
 */
export function aim(upper, fore, elbows, q, qe) {
  _u.copy(upper).normalize(); _f.copy(fore).normalize();
  if (!elbows) {
    // shortcut: assumes the default elbow row (3.5 px upper arm, 6.5 px forearm); fine for any row.
    q.setFromUnitVectors(DOWN, _x.copy(_u).multiplyScalar(3.5).addScaledVector(_f, 6.5).normalize());
    qe.identity();
    return;
  }
  // The upper arm's front faces the way the elbow bends; a straight arm faces forwards.
  _z.copy(_f).addScaledVector(_u, -_f.dot(_u));
  if (_z.lengthSq() < 1e-6) _z.set(0, 0, 1).addScaledVector(_u, -_u.z);
  if (_z.lengthSq() < 1e-6) _z.set(1, 0, 0);
  _z.normalize();
  _y.copy(_u).negate();
  _x.crossVectors(_y, _z).normalize();
  _z.crossVectors(_x, _y);
  q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  qe.setFromUnitVectors(DOWN, _f.applyQuaternion(_inv.copy(q).invert()));
}

/** The arm directions a pose sets for one side at time t, or null if it leaves that arm alone. */
function poseArm(def, side, t) {
  if (def.arms) { const a = def.arms[side]; return a && { upper: V(...a.upper), fore: V(...a.fore) }; }
  if (side === 'left' && !def.both) return null;
  const a = def.right(t);
  if (side === 'left') { mirrorX(a.upper); mirrorX(a.fore); }
  return a;
}

/**
 * The tracked arms as a pose you can save: each arm in view, as torso-space directions (undoing
 * the body turn that apply() puts back). null if neither arm is tracked.
 */
export function capturePose(tracked, settings) {
  const follow = settings.tracking.bodyFollow;
  const inv = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, tracked.headYaw * follow, tracked.lean + tracked.headRoll * 0.15 * follow)).invert();
  const dir = (...qs) => { const v = DOWN.clone(); for (const q of qs) v.applyQuaternion(q); return v.applyQuaternion(inv).toArray().map((n) => +n.toFixed(4)); };
  const arms = {};
  for (const side of ['left', 'right']) {
    const a = tracked.arms?.[side];
    if (a && a.w > 0.5) arms[side] = { upper: dir(a.q), fore: dir(a.qe, a.q) };   // mostly tracked, not the idle pose
  }
  return arms.left || arms.right ? arms : null;
}

const _q = new THREE.Quaternion(), _qe = new THREE.Quaternion(), _torso = new THREE.Quaternion(), _e = new THREE.Euler();
const mirrorX = (v) => { v.x = -v.x; return v; };

export class PosePlayer {
  /** list: every pose that can be turned on (built-in and your own). */
  constructor(list = () => POSES) {
    this.list = list;
    this.active = null;   // id of the pose that's on
    this.def = null;      // the pose being shown (kept while it fades out)
    const side = () => ({ q: new THREE.Quaternion(), qe: new THREE.Quaternion(), k: 0 });
    const arm = () => ({ q: new THREE.Quaternion(), qe: new THREE.Quaternion(), w: 0, seen: false });
    this.sides = { left: side(), right: side() };
    this.out = { left: arm(), right: arm() };
  }

  /** Turn a pose on, or off if it's already on. Returns the pose that's now on (or null). */
  toggle(id) {
    this.active = this.active === id ? null : id;
    if (this.active) this.def = this.list().find((p) => p.id === id) || null;
    if (!this.def) this.active = null;
    return this.active;
  }

  /**
   * The tracked pose with the pose that's on blended over its arms, head and face. t: seconds.
   * Returns a copy: the tracked pose object is the filter's own state.
   */
  apply(tracked, settings, dt, t) {
    const def = this.def, on = !!this.active;
    if (!def) return tracked;
    const pose = { ...tracked, arms: { ...tracked.arms } };
    if (def.headRoll) pose.headRoll += def.headRoll * Math.max(this.sides.left.k, this.sides.right.k);
    // Poses are in torso space; the arms are in avatar space (model.js turns the torso like this).
    const follow = settings.tracking.bodyFollow;
    _torso.setFromEuler(_e.set(0, pose.torsoYaw ?? pose.headYaw * follow, pose.torsoRoll ?? pose.lean + pose.headRoll * 0.15 * follow));
    const ease = 1 - Math.exp(-dt * 15);
    let shown = false;
    for (const side of ['left', 'right']) {
      const s = this.sides[side];
      const arm = on && poseArm(def, side, t), uses = !!arm;
      if (uses) {
        const { upper, fore } = arm;
        aim(upper, fore, settings.model.elbows, _q, _qe);
        _q.premultiply(_torso);
        if (s.k < 0.01) { s.q.copy(_q); s.qe.copy(_qe); } else { s.q.slerp(_q, ease); s.qe.slerp(_qe, ease); }
      }
      s.k = Math.max(0, Math.min(1, s.k + (uses ? dt : -dt) * 5));   // 0.2 s blend in / out
      if (s.k <= 0) continue;
      shown = true;
      const tr = tracked.arms?.[side] || { w: 0, seen: false }, o = this.out[side];
      if (tr.w < 0.01) { o.q.copy(s.q); o.qe.copy(s.qe); }
      else { o.q.copy(tr.q).slerp(s.q, s.k); o.qe.copy(tr.qe).slerp(s.qe, s.k); }
      o.w = tr.w + (1 - tr.w) * s.k;
      o.seen = tr.seen;
      pose.arms[side] = o;
    }
    if (on && def.face) {
      if (def.face.mouth !== undefined) pose.mouthLevel = Math.max(pose.mouthLevel | 0, def.face.mouth);
      if (def.face.eyesClosed) pose.blinkL = pose.blinkR = true;
    }
    if (!on && !shown) this.def = null;   // fully faded out
    return pose;
  }
}
