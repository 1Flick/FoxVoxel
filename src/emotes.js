// Emotes: little pixel pictures (heart, anger mark, ...) that pop up above the head for a
// few seconds. Placed and billboarded like the nametag (nametag.js, static mode). Each emote is
// plain data in settings.emotes.list, so custom ones are saved and reach OBS with the settings.
// An emote's picture is n×n pixels (up to MAX_N), either `pixels` ('#rrggbb' or null each: the built-ins)
// or `img`, a PNG data URL (anything painted or uploaded: far smaller than pixels once it's big).
// cx, cy: the pixel it's centred on (where it's placed, and what it grows from); the middle if not set.
import * as THREE from 'three';

// _t marks text for translation without loading i18n.js (the Node checks load this file on its own): pages show it through t().
const _t = (s) => s;

// Where an emote shows, in Minecraft pixels from the head pivot (the bottom of the head; its top is at y 8).
// The corners overlap the head a little, like a manga mark, so a close-up camera still shows them.
export const SPOTS = { above: [0, 12, 0], left: [-6, 7, 0], right: [6, 7, 0] };
export const ANIMS = { [_t('Pop')]: 'pop', [_t('Float up')]: 'float', [_t('Float down')]: 'sink', [_t('Fade')]: 'fade', [_t('Bounce')]: 'bounce' };
export const MAX_N = 512;
export const SIZES = [16, 32, 64, 128, 256, 512];
const IN = 0.25, OUT = 0.3;   // seconds to appear / disappear
const MAX = 6;                // emotes showing at once

// The built-in emotes: settings, and a picture of n×n pixels as rows of letters ('.' = see-through)
// or as a PNG data URL (img).
const ART = {
  heart: { n: 12, name: _t('Heart'), key: 'q', anim: 'pop', spot: 'custom', x: 6, y: 7, z: 0, size: 5, duration: 2.5, stack: false, cx: 6, cy: 6,
    img: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAYAAABWdVznAAAAoklEQVR4AXTNrRECMRRF4RCJwlECgg6wFEQHCDqgICwdICgBh8LCfm82mZD9mbmbk/Pum+Q0fvv15ivjtR6cFBELxG13SILLEHOC+QwIF8GcYE4wFy8Q2+vFETGUuHS/utD5xWtdeJ3Oi6V2kB+f9+r4vLdulnV04wVAzDYHaaYzYIoFQBjgNpxZcXWBMFDAgjlc8rdAKigK5tpMFgwVBff5AQAA//8OD7btAAAABklEQVQDAEXBURlNDvvDAAAAAElFTkSuQmCC' },
  anger: { n: 12, name: _t('Angry'), key: 'w', anim: 'bounce', spot: 'right', x: 6, y: 7, z: 0, size: 5, duration: 2.5, stack: false,
    colors: { a: '#ff3b3b', b: '#a51616' }, rows: [
      '............', '...aa..aa...', '...ab..ba...', '.aaab..baaa.', '.abbb..bbba.', '............',
      '............', '.abbb..bbba.', '.aaab..baaa.', '...ab..ba...', '...aa..aa...', '............'] },
  sweat: { n: 12, name: _t('Sweat'), key: 'e', anim: 'float', spot: 'left', x: -6, y: 7, z: 0, size: 5, duration: 2.5, stack: false,
    colors: { a: '#0b2747', b: '#4aa8ff', c: '#e6f4ff' }, rows: [
      '............', '.....aa.....', '....abba....', '....abba....', '...abcbba...', '...acbbba...',
      '..abcbbbba..', '..abbbbbba..', '..abbbbbba..', '...abbbba...', '....aaaa....', '............'] },
  question: { n: 12, name: _t('Question'), key: 'r', anim: 'pop', spot: 'custom', x: -6, y: 7, z: 0, size: 9.5, duration: 2.5, stack: false, cx: 6, cy: 6,
    img: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAYAAABWdVznAAAAfUlEQVR4AZSOuQ2AQAwEDRFtkEIBlEGtlEEBkNIGGWgCW3tgxCOt/OzO4dp+fjega5tDdX2vAAgu02AqdgoFgEFQTXp2ePQoAAZXP86GfNYawLrtFSFEgJepzHj0KAAGN57CZAqAxZtSgDNQBqcAJ6HPQBb0XfoHzkEe0noCAAD//3PsPq8AAAAGSURBVAMAwA0zYQYpIsUAAAAASUVORK5CYII=' },
  exclaim: { n: 12, name: _t('Surprised'), key: 't', anim: 'bounce', spot: 'right', x: 6, y: 7, z: 0, size: 5, duration: 2.5, stack: false,
    colors: { a: '#2b0a10', b: '#ff4a4a', c: '#e8314a' }, rows: [
      '....aaaa....', '....abba....', '....abba....', '....abba....', '....abba....', '....abba....',
      '....abba....', '....aaaa....', '....acca....', '....abba....', '....aaaa....', '............'] },
  music: { n: 12, name: _t('Music'), key: 'y', anim: 'float', spot: 'left', x: -6, y: 7, z: 0, size: 5, duration: 2.5, stack: false,
    colors: { a: '#10162e', b: '#8f7bff' }, rows: [
      '.....aaa....', '.....abbaa..', '.....abbbba.', '.....abaaba.', '.....aba.aa.', '.....aba....',
      '...aaaba....', '..abbbba....', '.abbbbba....', '.abbbbba....', '..abbba.....', '...aaa......'] },
  sleepy: { n: 12, name: _t('Sleepy'), key: 'u', anim: 'float', spot: 'right', x: 6, y: 7, z: 0, size: 5, duration: 2.5, stack: false,
    colors: { a: '#e8f0ff', b: '#8fb3e8' }, rows: [
      '............', '.......aaaa.', '.......bbab.', '........ab..', '.......aaaa.', '............',
      '.aaaaaaa....', '.bbbbbaa....', '....aaa.....', '...aab......', '.aaaaaaa....', '.bbbbbbb....'] },
  sparkle: { n: 12, name: _t('Sparkle'), key: 'i', anim: 'fade', spot: 'left', x: -6, y: 7, z: 0, size: 5, duration: 2.5, stack: true,
    img: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAYAAABWdVznAAAAeElEQVR4AXSOixGAIAxDgWF0CB1fh9Bl8FIJR3/cldCkD2glWP05urXphUA2DMgBMAFQca77XakOQBAVIQXMW7dLmNlL928NJkusMVyGMoMib3iKBaO8pwiVGRSB+hLNdRhDaylgDbKzA/gK1YIOsAO2D4HsdsAfAAAA//8C2B23AAAABklEQVQDAJr2PhnweNZxAAAAAElFTkSuQmCC' },
};

/** Default settings.emotes: the built-in emotes, and a key for each (emote id -> key, '' = none, like poses.keys). */
export const DEFAULT_EMOTES = () => ({
  keys: Object.fromEntries(Object.entries(ART).map(([id, a]) => [id, a.key])),
  list: Object.entries(ART).map(([id, { key, colors, rows, ...a }]) => ({
    ...newEmote(id, a.name, a.n), ...a,   // each sets its own spot and x, y, z
    ...(rows && { pixels: rows.join('').split('').map((c) => colors[c] || null) }),
  })),
});

/** A built-in emote as it ships (for Reset), or null for one of your own. */
export const defaultEmote = (id) => DEFAULT_EMOTES().list.find((e) => e.id === id) || null;

/** A blank emote with the default placement and timing. */
export function newEmote(id, name, n = 16, spot = 'right') {
  const [x, y, z] = SPOTS[spot];
  return { id, name, n, spot, x, y, z, size: 5, duration: 2.5, anim: 'pop', stack: false };
}

/** The picture's width and height in pixels (settings files can hold anything). */
export const sizeOf = (def) => Math.max(1, Math.min(MAX_N, def.n | 0));
/** The pixel the emote is centred on, [x, y] from its top left. */
export const center = (def) => {
  const n = sizeOf(def), ok = (v) => Number.isFinite(v) && v >= 0 && v <= n;
  return [ok(def.cx) ? def.cx : n / 2, ok(def.cy) ? def.cy : n / 2];
};
/** How far the picture shifts so its centre pixel sits on the spot: [right, up], in emote sizes. */
export const centerShift = (def) => { const n = sizeOf(def), [cx, cy] = center(def); return [0.5 - cx / n, cy / n - 0.5]; };

/**
 * Draw an emote's picture onto ctx, one canvas pixel per pixel. A PNG takes a moment to decode:
 * done() runs once the picture is there. Only PNG data URLs are drawn (never a link to load).
 */
export function drawPicture(ctx, def, done = () => {}) {
  if (typeof def.img === 'string' && def.img.startsWith('data:image/png;base64,')) {
    const im = new Image();
    im.onload = () => { ctx.drawImage(im, 0, 0); done(); };
    im.src = def.img;
    return;
  }
  const n = sizeOf(def);
  (Array.isArray(def.pixels) ? def.pixels : []).slice(0, n * n).forEach((p, i) => { if (p) { ctx.fillStyle = p; ctx.fillRect(i % n, Math.floor(i / n), 1, 1); } });
  done();
}

const backOut = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;   // overshoots a little, ends at 1

/**
 * How an emote looks `age` seconds after it was played: { scale, alpha, dy } (dy: Minecraft pixels up),
 * or null once it's over.
 */
export function emoteFrame(anim, age, duration) {
  if (!(age >= 0 && age < duration)) return null;
  const i = Math.min(1, age / IN), o = Math.min(1, (duration - age) / OUT);   // 0 -> 1 appearing, 1 -> 0 leaving
  switch (anim) {
    case 'pop': return { scale: backOut(i) * o, alpha: 1, dy: 0 };
    case 'float': return { scale: 1, alpha: Math.min(i, o), dy: age * 2 };   // rises 2 px a second
    case 'sink': return { scale: 1, alpha: Math.min(i, o), dy: -age * 2 };   // drops 2 px a second
    case 'bounce': return { scale: 1, alpha: Math.min(1, i * 2, o), dy: 3 * Math.abs(Math.cos(age * 9)) * Math.exp(-age * 4) };
    default: return { scale: 1, alpha: Math.min(i, o), dy: 0 };   // fade
  }
}

/**
 * The emotes showing after `def` is played. Without Stack it replaces everything showing; with Stack it
 * joins them (at most MAX), in the first slot free at its spot.
 */
export function spawn(active, def, now) {
  const keep = def.stack ? active.slice(-(MAX - 1)) : [];
  let slot = 0;
  while (keep.some((e) => e.slot === slot && e.def.x === def.x && e.def.y === def.y && e.def.z === def.z)) slot++;
  return [...keep, { def, start: now, slot }];
}
/** Where a slot sits from the spot, in emote sizes [x, y]: a small spiral, so stacked emotes pile up around it. */
export const slotShift = (slot) => [0.7 * Math.sqrt(slot) * Math.cos(slot * 2.4), 0.7 * Math.sqrt(slot) * Math.sin(slot * 2.4)];

function makeTexture(def) {
  const c = document.createElement('canvas');
  c.width = c.height = sizeOf(def);
  const t = new THREE.CanvasTexture(c);
  drawPicture(c.getContext('2d'), def, () => { t.needsUpdate = true; });
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = t.minFilter = THREE.NearestFilter;
  return t;
}

const _head = new THREE.Vector3(), _cam = new THREE.Vector3(), _mat = new THREE.Matrix4(), _off = new THREE.Vector3();
const PLANE = new THREE.PlaneGeometry(1, 1);

/** The emotes on screen: add `group` to the scene, play(def) one, update() every frame. */
export class EmoteLayer {
  constructor() {
    this.group = new THREE.Group();
    this.active = [];
  }

  play(def, now) {
    const next = spawn(this.active, def, now);
    for (const e of this.active) if (!next.includes(e)) this.remove(e);
    const e = next[next.length - 1];
    e.mesh = new THREE.Mesh(PLANE, new THREE.MeshBasicMaterial({
      map: makeTexture(def), transparent: true, depthWrite: false, depthTest: false, alphaTest: 0.01, toneMapped: false,
    }));
    e.mesh.renderOrder = 1000;   // on top of everything, like the nametag
    this.group.add(e.mesh);
    this.active = next;
  }

  remove(e) {
    this.group.remove(e.mesh);
    e.mesh.material.map.dispose();
    e.mesh.material.dispose();
  }

  /** Place each emote by the head, facing the camera. Must run after the avatar's update(). now: ms. */
  update(head, rootScale, camera, now) {
    if (!this.active.length) return;
    head.updateWorldMatrix(true, false);
    head.getWorldPosition(_head);
    camera.getWorldPosition(_cam);
    this.active = this.active.filter((e) => {
      const d = e.def, f = emoteFrame(d.anim, (now - e.start) / 1000, +d.duration || 0);
      if (!f) { this.remove(e); return false; }
      const size = (+d.size || 5) * rootScale, m = e.mesh, [sx, sy] = slotShift(e.slot);
      m.position.set(_head.x + (+d.x || 0) * rootScale + sx * size, _head.y + ((+d.y || 0) + f.dy) * rootScale + sy * size, _head.z + (+d.z || 0) * rootScale);
      m.quaternion.setFromRotationMatrix(_mat.lookAt(_cam, m.position, camera.up));
      const s = Math.max(1e-3, size * f.scale), [ox, oy] = centerShift(d);
      m.position.add(_off.set(ox * s, oy * s, 0).applyQuaternion(m.quaternion));   // centre pixel on the spot, and pops grow from it
      m.scale.setScalar(s);
      m.material.opacity = f.alpha;
      return true;
    });
  }
}
