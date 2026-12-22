// Face designer: a full-screen page for the designed face (facerig.js). Paint each part on its own
// pixel grid, drag it into place on the face, and choose how it follows your face.
import { drawFace, rigInput, spriteCanvas, spriteChanged, resizeSprite, mirrorSide, partBox, box, RIG_DEFAULTS, RES, rigEdits } from './facerig.js';
import { t } from './i18n.js';
import { ask } from './dialog.js';
import { composeState, visibleFace, facePalette, rgbToHex, patchSize, editPatch } from './faces.js';

const PARTS = {
  skin: { label: t('Default face'), help: t("The skin's own face under the designed face, one square per skin pixel (16 × 16 on HD 128 × 128 skins): paint out the skin's eyes and mouth so the designed ones replace them, without editing the skin file. Erase goes back to the skin. Separate from the Simple face editor's Normal face, which shows where the designed eyes or mouth are off.") },
  eye: { label: t('Eye'), help: t("The white of the eye. Turn it off for pupils only: the eye's shape still limits how far they go.") },
  pupil: { label: t('Pupil'), help: t('Follows where you look, as far as the look range allows.') },
  closed: { label: t('Closed eye'), help: t('Shown when the eye is shut, centred on the eye. Leave it empty to show nothing.') },
  brow: { label: t('Eyebrow'), help: t('Rises and lowers with your eyebrows. It moves with the eye.') },
  mouth: { label: t('Mouth'), help: t('Opens while you talk (between the smallest and largest size) and smiles or frowns with you, talking or not. Painted: the open shapes stretch; leave Open smile or Open frown empty to use Open.') },
  face: { label: t('Whole face'), help: t('Settings for the whole designed face.') },
};
const MOUTH_SHAPES = { closed: t('Closed'), smile: t('Smile'), frown: t('Frown'), open: t('Open (talking)'), openSmile: t('Open smile'), openFrown: t('Open frown') };
const HIDE_EYE = { '': t('Both eyes'), L: t('Only the eye on the left (eyepatch on the right)'), R: t('Only the eye on the right (eyepatch on the left)') };
const LAYERS = { auto: t('Whichever layer shows'), inner: t('Inner layer (face)'), outer: t('Outer layer (hat, glasses)') };
const BLINK = { lid: t('Eyelid closes, then the closed eye'), swap: t('Switch to the closed eye'), none: t("Eyes don't close") };
const EYEDROPPER = '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M11.5 1.5a2.1 2.1 0 0 1 3 3L12.6 6.4l.7.7-1.4 1.4-.7-.7L5 13.9 2.5 14.5l-1 1-1-1 1-1 .6-2.5 6.1-6.1-.7-.7 1.4-1.4.7.7z"/></svg>';
const PREVIEW = 384, GRID = 320, MAX_PX = 128, STEP = 0.05;
// All parts' pixels together. Painted, each takes ~10 characters of settings: this keeps the designed face
// well under the hosted site's relay limit (relay.js MAX_RELAY, 200,000 characters) with room for the rest.
const MAX_PIXELS = 12000;
const rigPixels = (rig) => [...Object.values(rig.sides).flatMap((s) => Object.values(s)), ...Object.values(rig.mouth.shapes).map((sprite) => ({ sprite }))]
  .reduce((n, p) => n + p.sprite.w * p.sprite.h, 0);
const TESTS = [['gx', t('Look left / right'), -1], ['gy', t('Look down / up'), -1], ['brow', t('Eyebrows'), -1], ['lid', t('Eyes closed'), 0], ['smile', t('Frown / smile'), -1], ['open', t('Mouth open'), 0]];

export class FaceStudio {
  constructor(app) {
    this.app = app;
    this.open = false;
    this.part = 'eye';
    this.side = 'R';            // which eye, when they aren't mirrored
    this.shape = 'closed';      // painted mouth shape being edited
    this.tool = 'paint';
    this.color = '#2b2b33';
    this.recent = [];
    this.test = false;
    this.sliders = { gx: 0, gy: 0, brow: 0, lid: 0, smile: 0, open: 0 };
    this.el = document.createElement('div');
    this.el.id = 'studio';
    this.el.innerHTML = `
      <header><b>${t('Face designer')}</b><label><input type="checkbox" class="st-on" data-use="useEyes"> ${t('Use these eyes on the model')}</label><label><input type="checkbox" class="st-on" data-use="useMouth"> ${t('Use this mouth on the model')}</label>
        <span class="st-gap"></span><button class="st-x" title="${t('Close (Esc)')}">${t('Done')}</button></header>
      <div class="st-body">
        <nav class="st-parts">${Object.entries(PARTS).map(([k, p]) => `<button data-part="${k}">${p.label}</button>`).join('')}
          <div class="st-sides"><button data-side="R">${t('Eye on the left')}</button><button data-side="L">${t('Eye on the right')}</button></div></nav>
        <section class="st-paint">
          <div class="st-tabs">${Object.entries(MOUTH_SHAPES).map(([k, label]) => `<button data-shape="${k}">${label}</button>`).join('')}</div>
          <p class="st-help"></p>
          <div class="st-grid-wrap"><canvas class="st-grid"></canvas></div>
          <div class="st-tools">
            <button data-tool="paint" title="${t('Left click')}">${t('Paint')}</button><button data-tool="erase" title="${t('Right click')}">${t('Erase')}</button>
            <button data-tool="pick" title="${t('Pick a colour from this grid or the face (Alt + click)')}">${EYEDROPPER} ${t('Pick')}</button><input type="color" class="st-color" title="${t('Paint colour')}">
            <label class="st-size">${t('Pixels')} <input type="number" class="st-w" min="1" max="${MAX_PX}"> × <input type="number" class="st-h" min="1" max="${MAX_PX}"></label>
            <button class="st-clear">${t('Clear')}</button>
          </div>
          <div class="st-swatches"></div>
        </section>
        <section class="st-view">
          <canvas class="st-face" width="${PREVIEW}" height="${PREVIEW}"></canvas>
          <p class="st-hint">${t('Drag to move the selected part, scroll to resize it. With Pick on (or Alt held), click to take a colour from the face. The hat layer shows faded.')}</p>
          <div class="st-opts"></div>
          <div class="st-test"><label><input type="checkbox" class="st-testing"> ${t('Test with sliders instead of your face')}</label>
            ${TESTS.map(([k, label, lo]) => `<label class="st-f">${label}<input type="range" data-test="${k}" min="${lo}" max="1" step="0.01" value="0"><input type="number" class="st-num" min="${lo}" max="1" step="0.01" value="0"></label>`).join('')}</div>
        </section>
      </div>`;
    document.body.appendChild(this.el);
    const q = (s) => this.el.querySelector(s);
    this.grid = q('.st-grid');
    this.face = q('.st-face');
    this.bind(q);
  }

  get rig() { return this.app.settings.face.rig; }
  /** Which eye's copy of a part is edited: the left one mirrors the right unless that part is edited separately. */
  sideFor(part) { return this.rig.separate?.[part] ? this.side : 'R'; }
  get editSide() { return this.sideFor(this.part); }

  /** { owner, key }: where the sprite being painted lives, or null when this part has none. */
  target() {
    if (this.part === 'face') return null;
    if (this.part === 'skin') {
      // The Default face patch (faces.js 'designed'): a sprite, one pixel per skin texel (16×16 on HD 128×128 skins), whose empty pixels show the skin.
      const n = patchSize(this.app.skin), px = editPatch((this.app.settings.face.patches ||= {}), 'designed', n);
      if (this._skin?.sprite.px !== px) this._skin = { sprite: { w: n, h: n, px } };
      return { owner: this._skin, key: 'sprite' };
    }
    if (this.part === 'mouth') return this.rig.mouth.style === 'paint' ? { owner: this.rig.mouth.shapes, key: this.shape } : null;
    return { owner: this.rig.sides[this.editSide][this.part], key: 'sprite' };
  }
  get sprite() { const tg = this.target(); return tg && tg.owner[tg.key]; }

  bind(q) {
    q('.st-x').onclick = () => this.toggle(false);
    window.addEventListener('keydown', (e) => { if (this.open && e.key === 'Escape') this.toggle(false); });
    this.el.querySelectorAll('.st-on').forEach((c) => (c.onchange = () => { this.rig[c.dataset.use] = c.checked; this.saved(); }));   // not a Default face edit
    this.el.querySelectorAll('[data-part]').forEach((b) => (b.onclick = () => { this.part = b.dataset.part; this.refresh(); }));
    this.el.querySelectorAll('[data-side]').forEach((b) => (b.onclick = () => { this.side = b.dataset.side; this.refresh(); }));
    this.el.querySelectorAll('[data-shape]').forEach((b) => (b.onclick = () => { this.shape = b.dataset.shape; this.refresh(); }));
    this.el.querySelectorAll('[data-tool]').forEach((b) => (b.onclick = () => { this.tool = b.dataset.tool; this.refreshTools(); }));
    q('.st-color').oninput = (e) => { this.color = e.target.value; this.tool = 'paint'; this.refreshTools(); };
    q('.st-clear').onclick = () => { const s = this.sprite; if (s) { s.px.fill(null); this.painted(s); } };
    for (const [cls, dim] of [['.st-w', 'w'], ['.st-h', 'h']]) {
      q(cls).onchange = (e) => {
        const tg = this.target(), s = tg?.owner[tg.key];
        if (!s) return;
        const n = Math.max(1, Math.min(MAX_PX, Math.round(+e.target.value) || 1));
        const w = dim === 'w' ? n : s.w, h = dim === 'h' ? n : s.h;
        if (rigPixels(this.rig) - s.w * s.h + w * h > MAX_PIXELS) {
          e.target.value = s[dim];
          return this.app.toast(t('Too many pixels: the designed face can have {n} in all, so it stays small enough to send to OBS. Make another part smaller first.', { n: MAX_PIXELS.toLocaleString() }), true);
        }
        tg.owner[tg.key] = resizeSprite(s, w, h);
        this.changed();
        this.refresh();
      };
    }
    q('.st-testing').onchange = (e) => { this.test = e.target.checked; };
    this.el.querySelectorAll('.st-test .st-f').forEach((row) => {
      const [r, n] = row.querySelectorAll('input');
      const set = () => { this.sliders[r.dataset.test] = +r.value; this.test = true; q('.st-testing').checked = true; };
      r.oninput = () => { n.value = r.value; set(); };
      n.oninput = () => { if (n.value !== '') { r.value = n.value; set(); } };   // the slider clamps the typed value
      n.onchange = () => { n.value = r.value; };
    });
    this.bindGrid();
    this.bindFace();
  }

  // ---- Painting a part's pixels -------------------------------------------------------------
  bindGrid() {
    const g = this.grid;
    const at = (e) => {
      const s = this.sprite, r = g.getBoundingClientRect();
      if (!s) return -1;
      const x = Math.floor(((e.clientX - r.left) / r.width) * s.w), y = Math.floor(((e.clientY - r.top) / r.height) * s.h);
      return x >= 0 && x < s.w && y >= 0 && y < s.h ? y * s.w + x : -1;
    };
    let mode = null;
    g.addEventListener('contextmenu', (e) => e.preventDefault());
    g.addEventListener('pointerdown', (e) => {
      const i = at(e);
      if (i < 0) return;
      if (e.altKey || this.tool === 'pick') {
        const c = this.sprite.px[i];
        if (c) { this.color = c; this.tool = 'paint'; this.refreshTools(); }
        return;
      }
      mode = { color: e.button === 2 || this.tool === 'erase' ? null : this.color };
      g.setPointerCapture(e.pointerId);
      this.paint(i, mode.color);
    });
    g.addEventListener('pointermove', (e) => { const i = at(e); if (mode && i >= 0) this.paint(i, mode.color); });
    g.addEventListener('pointerup', () => {
      if (mode?.color && !this.recent.includes(mode.color)) { this.recent.unshift(mode.color); this.recent.length = Math.min(8, this.recent.length); this.refreshSwatches(); }
      mode = null;
    });
  }

  paint(i, color) {
    const s = this.sprite;
    if (s.px[i] === color) return;
    s.px[i] = color;
    this.painted(s);
  }

  painted(s) {
    spriteChanged(s);
    this.drawGrid();
    this.changed();
  }

  // ---- Placing parts on the face preview ----------------------------------------------------
  /** { owner, x, y, size }: the keys that place the selected part (size: the w / h that scrolling resizes). */
  placement() {
    const S = this.rig.sides[this.editSide];
    switch (this.part) {
      case 'eye': return { owner: S.eye, x: 'x', y: 'y', size: S.eye };
      case 'closed': return { owner: this.rig.sides[this.sideFor('eye')].eye, x: 'x', y: 'y', size: S.closed };   // the closed eye sits on the eye
      case 'pupil': return { owner: S.pupil, x: 'dx', y: 'dy', size: S.pupil };
      case 'brow': return { owner: S.brow, x: 'dx', y: 'dy', size: S.brow };
      case 'mouth': return { owner: this.rig.mouth, x: 'x', y: 'y', size: this.rig.mouth };
      default: return null;
    }
  }

  bindFace() {
    const f = this.face;
    const skinPx = (e) => { const r = f.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 8, ((e.clientY - r.top) / r.height) * 8]; };
    const snap = (v) => Math.round(v * 100) / 100;
    let drag = null;
    f.addEventListener('pointerdown', (e) => {
      const [x, y] = skinPx(e);
      if (e.altKey || this.tool === 'pick') return this.pickFace(x, y);
      const p = this.placement();
      if (!p) return;
      // Mirrored eyes: dragging the one on the right moves the pair the way the pointer goes.
      const sign = this.part !== 'mouth' && this.sideFor(this.part === 'closed' ? 'eye' : this.part) === 'R' && x > 4 ? -1 : 1;
      drag = { p, x, y, sign, x0: p.owner[p.x], y0: p.owner[p.y] };
      f.setPointerCapture(e.pointerId);
    });
    f.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const [x, y] = skinPx(e), { p } = drag;
      p.owner[p.x] = snap(drag.x0 + (x - drag.x) * drag.sign);
      p.owner[p.y] = snap(drag.y0 + (y - drag.y));
      this.changed();
    });
    f.addEventListener('pointerup', () => { if (drag) { drag = null; this.renderOpts(); } });
    f.addEventListener('wheel', (e) => {
      const p = this.placement();
      if (!p) return;
      e.preventDefault();
      // Width and height grow together; the sliders change them separately.
      const k = e.deltaY < 0 ? 1.05 : 1 / 1.05, s = p.size;
      for (const key of s.h === undefined ? ['w'] : ['w', 'h']) s[key] = Math.max(STEP, Math.min(8, snap(s[key] * k)));
      this.changed();
      this.renderOpts();
    }, { passive: false });
  }

  /** Take the colour showing at (x, y) skin pixels on the face: the designed face's outer parts, hat layer, its inner parts, then the skin. */
  pickFace(x, y) {
    const at = (c, k) => {
      const v = c?.getContext('2d').getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data;
      return v && v[3] >= 128 ? rgbToHex(v[0], v[1], v[2]) : null;
    };
    const sc = this.app.skin.scale, color = at(this._fo, RES) || at(this.hat, sc) || at(this._fc, RES) || at(this.inner, sc);
    if (!color) return;
    this.color = color;
    this.tool = 'paint';
    this.refreshTools();
  }

  /** The selected part's box at rest, in skin pixels, for the outline. */
  selBox() {
    const r = this.rig, m = r.mouth;
    if (this.part === 'face' || this.part === 'skin') return null;
    if (this.part !== 'mouth') return partBox(r, this.editSide, this.part);
    const s = m.shapes[this.shape];
    return { x: m.x, y: m.y, w: m.w, h: m.style === 'paint' ? (this.shape.startsWith('open') ? m.openMax : m.h) : Math.max(m.openMax, m.lineWidth) };
  }

  // ---- The selected part's settings ---------------------------------------------------------
  fields() {
    const r = this.rig, S = r.sides[this.editSide], m = r.mouth, step = STEP;
    const size = (o) => [[o, 'w', t('Width'), 'range', step, 8, step], [o, 'h', t('Height'), 'range', step, 8, step]];
    const place = (o, x, y, lo, hi) => [[o, x, t('Left / right'), 'range', lo, hi, step], [o, y, t('Up / down'), 'range', lo, hi, step], ...size(o)];
    const blink = [r, 'blink', t('When you blink'), 'select', BLINK];
    const browBlink = [r, 'browBlink', t('Eyebrows drop when the eye closes'), 'range', 0, 3, step];
    const open = [[m, 'openMin', t('Open: smallest'), 'range', 0, 8, step], [m, 'openMax', t('Open: largest'), 'range', 0, 8, step]];
    const sep = (part, label) => [(r.separate ||= {}), part, label, 'check'];
    const eyesOuter = [r, 'eyesOuter', t('Eyes on the outer layer (over the hat layer)'), 'check'];
    const mouthOuter = [r, 'mouthOuter', t('Mouth on the outer layer (over the hat layer)'), 'check'];
    switch (this.part) {
      case 'skin': return [[(this.app.settings.face.layers ||= {}), 'designed', t('Paints on'), 'select', LAYERS]];
      case 'eye': return [sep('eye', t('Edit eyes separately')), [S.eye, 'show', t('Show the eye'), 'check'], ...place(S.eye, 'x', 'y', 0, 8), blink, eyesOuter];
      case 'pupil': return [sep('pupil', t('Edit pupils separately')), [S.pupil, 'show', t('Show the pupil'), 'check'], [S.pupil, 'clip', t('Keep inside the eye'), 'check'],
        ...place(S.pupil, 'dx', 'dy', -4, 4), [S.pupil, 'rangeX', t('Look range left / right'), 'range', 0, 4, step], [S.pupil, 'rangeY', t('Look range up / down'), 'range', 0, 4, step]];
      case 'closed': return [sep('closed', t('Edit closed eyes separately')), ...size(S.closed), blink, browBlink];
      case 'brow': return [sep('brow', t('Edit eyebrows separately')), [S.brow, 'show', t('Show the eyebrow'), 'check'], ...place(S.brow, 'dx', 'dy', -4, 4),
        [S.brow, 'raise', t('Raises by'), 'range', 0, 3, step], [S.brow, 'lower', t('Lowers by'), 'range', 0, 3, step], browBlink];
      case 'mouth': return [[m, 'style', t('Mouth'), 'select', { shape: t('Built from settings (smooth)'), paint: t('Painted shapes') }], mouthOuter,
        [m, 'x', t('Left / right'), 'range', 0, 8, step], [m, 'y', t('Up / down'), 'range', 0, 8, step], [m, 'w', t('Width'), 'range', step, 8, step],
        ...(m.style === 'paint' ? [[m, 'h', t('Height (closed, smile, frown)'), 'range', step, 8, step]] : []),
        [m, 'widen', t('Wider when smiling'), 'range', 0, 4, step], [m, 'widenTalk', t('Wider when talking'), 'range', 0, 4, step], ...open,
        ...(m.style === 'paint' ? [[m, 'exprAt', t('Smile / frown needed to switch'), 'range', 0.05, 1, 0.05]]
          : [[m, 'curve', t('Smile / frown curve'), 'range', 0, 3, step], [m, 'lineWidth', t('Line thickness'), 'range', 0.02, 1, 0.01],
            [m, 'line', t('Line colour'), 'color'], [m, 'inside', t('Inside colour'), 'color'], [m, 'showTeeth', t('Teeth'), 'check'], [m, 'teeth', t('Teeth colour'), 'color']])];
      default: return [[r, 'smooth', t('Soften painted pixels'), 'check'], [r, 'hideEye', t('Show'), 'select', HIDE_EYE],
        [r, 'cover', t("Cover the skin's own face"), 'check'], [r, 'coverColor', t('Cover colour'), 'color'], blink, browBlink, eyesOuter, mouthOuter];
    }
  }

  field([obj, key, label, type, a, b, c]) {
    const row = document.createElement('label');
    row.className = 'st-f';
    row.append(label);
    let input;
    if (type === 'select') {
      input = document.createElement('select');
      input.innerHTML = Object.entries(a).map(([v, text]) => `<option value="${v}">${text}</option>`).join('');
      input.value = obj[key] ?? Object.keys(a)[0];   // unset: the first option is the default
    } else {
      input = document.createElement('input');
      input.type = type === 'check' ? 'checkbox' : type;
      if (type === 'range') Object.assign(input, { min: a, max: b, step: c });
      if (type === 'check') input.checked = obj[key];
      else input.value = obj[key] || (type === 'color' ? this.app.avatar.tone : 0);
    }
    const num = type === 'range' ? Object.assign(document.createElement('input'), { type: 'number', className: 'st-num', min: a, max: b, step: c }) : null;
    const show = () => num && (num.value = String(+(+input.value).toFixed(2)));
    input.oninput = () => {
      obj[key] = type === 'check' ? input.checked : type === 'range' ? +input.value : input.value;
      if (document.activeElement !== num) show();   // don't rewrite the box while it's being typed in
      // A part now edited separately: the eye on the right's copy starts as the mirror of the one on the left, so nothing moves.
      if (obj === this.rig.separate && obj[key]) this.rig.sides.L[key] = mirrorSide(this.rig.sides.R)[key];
      this.changed();
      if (type === 'select' || type === 'check') this.refresh();   // other settings may now apply
    };
    row.append(input);
    if (num) {
      // Typed values go through the slider, which clamps them to its range and step.
      num.oninput = () => { if (num.value !== '') { input.value = num.value; input.oninput(); } };
      num.onchange = show;
      row.append(num);
      show();
    }
    return row;
  }

  renderOpts() {
    const box = this.el.querySelector('.st-opts');
    box.replaceChildren(...this.fields().map((f) => this.field(f)));
    if (this.part === 'face') {
      const reset = document.createElement('button');
      reset.textContent = t('Start over with the default face');
      reset.onclick = async () => {
        if (!(await ask(t('Replace your designed face with the default one?'), { ok: t('Replace'), danger: true }))) return;
        Object.assign(this.rig, { ...RIG_DEFAULTS(), useEyes: this.rig.useEyes, useMouth: this.rig.useMouth });   // in place: the menu checkbox is bound to it
        this.changed();
        this.refresh();
      };
      box.append(reset);
    }
  }

  // ---- Page ----------------------------------------------------------------------------------
  toggle(force) {
    this.open = force ?? !this.open;
    this.el.style.display = this.open ? 'flex' : 'none';
    if (this.open) this.refresh();
  }

  changed() {
    if (this.part === 'skin') {   // the skin's own face: rebuild the head and the preview's skin
      this.app.settings.face.autoGenerated = false;
      this.app.avatar.invalidateFaces();
      this.refreshFace();
    }
    this.saved();
  }

  saved() {
    rigEdits.n++;
    this.app.rigCtrls?.forEach((c) => c.updateDisplay());
    this.app.save();
  }

  /** The model follows the test sliders while the page is open with them on. Also keeps the pose for the preview. */
  apply(pose) {
    if (this.open && this.test) {
      const s = this.sliders;
      pose = { ...pose, blinkL: false, blinkR: false, mouthLevel: s.open > 0 ? 1 : 0, talk: s.open,
        expr: { gx: s.gx, gy: s.gy, browL: s.brow, browR: s.brow, smile: s.smile, lidL: s.lid, lidR: s.lid } };
    }
    this.pose = pose;
    return pose;
  }

  refresh() {
    if (!this.open) return;
    const r = this.rig, eyePart = !['mouth', 'face', 'skin'].includes(this.part);
    this.el.querySelectorAll('.st-on').forEach((c) => (c.checked = r[c.dataset.use]));
    this.el.querySelectorAll('[data-part]').forEach((b) => b.classList.toggle('on', b.dataset.part === this.part));
    this.el.querySelector('.st-sides').hidden = !eyePart || !r.separate?.[this.part];
    this.el.querySelectorAll('[data-side]').forEach((b) => b.classList.toggle('on', b.dataset.side === this.side));
    this.el.querySelector('.st-tabs').hidden = !(this.part === 'mouth' && r.mouth.style === 'paint');
    this.el.querySelectorAll('[data-shape]').forEach((b) => b.classList.toggle('on', b.dataset.shape === this.shape));
    const s = this.sprite;
    this.el.querySelector('.st-help').textContent = PARTS[this.part].help + (this.part === 'mouth' && !s ? ` ${t('Choose "Painted shapes" to paint it yourself.')}` : '');
    for (const el of this.el.querySelectorAll('.st-grid-wrap, .st-tools, .st-swatches')) el.hidden = !s;
    if (s) { this.el.querySelector('.st-w').value = s.w; this.el.querySelector('.st-h').value = s.h; }
    this.el.querySelector('.st-size').hidden = this.part === 'skin';   // the skin's face is sized by the skin
    this.refreshFace();
    this.refreshTools();
    this.refreshSwatches();
    this.renderOpts();
    this.drawGrid();
    this.draw();
  }

  /** The skin's face for the preview (inner layer under the designed face, hat layer over it) and the Default face grid. */
  refreshFace() {
    const { skin, settings } = this.app, sc = skin.scale;
    this.rawFace = toCanvas(visibleFace(skin.data, sc, settings.model.showOuter, settings.face.layers?.designed || 'auto'));
    const data = composeState(skin, settings, { eyeR: false, eyeL: false, mouth: 0, designedEyes: true, designedMouth: true });
    this.inner = toCanvas(visibleFace(data, sc, false));
    const n = 8 * sc, hat = new ImageData(n, n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const k = ((8 * sc + y) * data.width + 40 * sc + x) * 4;
      if (settings.model.showOuter) hat.data.set(data.data.subarray(k, k + 4), (y * n + x) * 4);
    }
    this.hat = toCanvas(hat);
  }

  refreshTools() {
    this.el.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === this.tool));
    this.el.querySelector('.st-color').value = this.color;
    this.el.classList.toggle('picking', this.tool === 'pick');
  }

  refreshSwatches() {
    const extra = ['#ffffff', '#f4f4f4', '#2b2b33', '#000000', '#3b2a26', '#5a1a22', '#d46a7e', '#4a90d9', '#3ddc84'];
    // Only real colours: picked pixel values come from settings files, and this goes into HTML.
    const cols = [...new Set([...this.recent, ...facePalette(this.app.skin, this.app.settings.model.showOuter), ...extra])].filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 24);
    const box = this.el.querySelector('.st-swatches');
    box.innerHTML = cols.map((c) => `<button style="background:${c}" data-c="${c}" title="${c}"></button>`).join('');
    box.querySelectorAll('button').forEach((b) => (b.onclick = () => { this.color = b.dataset.c; this.tool = 'paint'; this.refreshTools(); }));
  }

  drawGrid() {
    const s = this.sprite;
    if (!s) return;
    const cell = Math.max(4, Math.floor(GRID / Math.max(s.w, s.h))), g = this.grid, ctx = g.getContext('2d');
    g.width = s.w * cell; g.height = s.h * cell;
    ctx.imageSmoothingEnabled = false;
    if (this.part === 'skin') ctx.drawImage(this.rawFace, 0, 0, g.width, g.height);   // empty pixels show the skin
    else for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {   // checkerboard = see-through
      ctx.fillStyle = (x + y) % 2 ? '#232836' : '#1b1f2a';
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
    ctx.drawImage(spriteCanvas(s), 0, 0, g.width, g.height);
    if (this.part === 'skin') {   // corner marks: painted here, not the skin
      ctx.fillStyle = '#7fd4c4';
      s.px.forEach((c, i) => {
        if (!c) return;
        const x = (i % s.w + 1) * cell, y = Math.floor(i / s.w) * cell;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 8); ctx.lineTo(x - 8, y); ctx.fill();
      });
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    for (let x = 1; x < s.w; x++) { ctx.moveTo(x * cell + 0.5, 0); ctx.lineTo(x * cell + 0.5, g.height); }
    for (let y = 1; y < s.h; y++) { ctx.moveTo(0, y * cell + 0.5); ctx.lineTo(g.width, y * cell + 0.5); }
    ctx.stroke();
  }

  /** The face preview; runs every frame while open (main.js), so it follows your face or the sliders. */
  draw() {
    if (!this.open || !this.inner) return;
    const rig = this.rig, N = 8 * RES, ctx = this.face.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.inner, 0, 0, PREVIEW, PREVIEW);
    // The designed face in two layers, like the model: parts under the hat layer (faded here), then parts over it.
    const layer = (name, parts, cover) => {
      const c = (this[name] ||= document.createElement('canvas'));
      if (c.width !== N) c.width = c.height = N;
      drawFace(c.getContext('2d'), rig, rigInput(this.pose || {}), this.app.avatar.tone, parts, cover);
      ctx.imageSmoothingEnabled = true;   // the layer is finer than the preview: scale it down smoothly
      ctx.drawImage(c, 0, 0, PREVIEW, PREVIEW);
      ctx.imageSmoothingEnabled = false;
    };
    const out = { eyes: !!rig.eyesOuter, mouth: !!rig.mouthOuter };
    layer('_fc', { eyes: !out.eyes, mouth: !out.mouth }, { eyes: true, mouth: true });
    ctx.globalAlpha = 0.5;
    ctx.drawImage(this.hat, 0, 0, PREVIEW, PREVIEW);
    ctx.globalAlpha = 1;
    if (out.eyes || out.mouth) layer('_fo', out, null); else this._fo = null;
    const b = this.selBox();
    if (b) {
      const [x, y, w, h] = box(b.x, b.y, b.w, b.h).map((v) => (v * PREVIEW) / N);
      ctx.strokeStyle = '#7fd4c4';
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      ctx.setLineDash([]);
    }
  }
}

function toCanvas(img) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(img, 0, 0);
  return c;
}
