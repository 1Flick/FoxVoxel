// Hair motion painter: which of the head's outer-layer pixels keep still (red) and which swing (model.js hairStillAt).
import { t } from './i18n.js';
import { HEAD_SIDES, patchSize, resizePatch } from './faces.js';

const CELL = 34;
const SIDE_LABELS = { front: t('Front'), back: t('Back'), left: t('Left'), right: t('Right'), top: t('Top'), bottom: t('Bottom') };

export class HairEditor {
  constructor(app) {
    this.app = app;
    this.side = 'front';
    this.tool = 'still';
    this.open = false;
    this.hover = -1;
    this.el = document.createElement('div');
    this.el.id = 'hair-editor';
    this.el.className = 'hud';
    this.el.innerHTML = `
      <div class="fe-head"><b>${t('Hair editor')}</b><span class="fe-sub">${t('paint the pixels that keep still')}</span><button class="fe-x" title="${t('Close')}">x</button></div>
      <div class="fe-sides">${Object.keys(HEAD_SIDES).map((k) => `<button data-side="${k}">${SIDE_LABELS[k]}</button>`).join('')}</div>
      <p class="fe-help"></p>
      <div class="fe-canvas-wrap"><canvas width="${CELL * 8}" height="${CELL * 8}"></canvas></div>
      <div class="fe-tools">
        <button data-tool="still" title="${t('Keep still (left click)')}">${t('Keep still')}</button>
        <button data-tool="move" title="${t('Moves (right click)')}">${t('Moves')}</button>
      </div>
      <div class="fe-row">
        <button class="he-all" data-v="1">${t('All keep still')}</button>
        <button class="he-all" data-v="0">${t('All move')}</button>
      </div>
      <p class="fe-hint">${t('Only the outer layer is shown. Red pixels keep still when your head moves; the rest swing with hair motion. Glasses or a mask? Paint them red.')}</p>`;
    document.body.appendChild(this.el);
    this.canvas = this.el.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.bind();
  }

  /** Cells per side of the grid: one per skin texel (16 on an HD 128×128 skin). */
  get n() { return patchSize(this.app.skin); }
  /** This side as n×n cells of '0' / '1'. */
  cells() {
    const p = this.app.settings.model.hairStill[this.side];
    return p ? resizePatch([...p], this.n) : Array(this.n * this.n).fill('0');
  }
  /** Whether cell i of this side shows any outer-layer pixel (an empty cell can't be painted: it doesn't exist on the model). */
  shown(i) {
    const { data, scale: s } = this.app.skin, [su, sv] = HEAD_SIDES[this.side], n = this.n, k = (8 * s) / n;
    for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) {
      const px = (32 + su) * s + (i % n) * k + x, py = sv * s + Math.floor(i / n) * k + y;
      if (data.data[(py * data.width + px) * 4 + 3]) return true;
    }
    return false;
  }

  bind() {
    const q = (s) => this.el.querySelector(s);
    q('.fe-x').onclick = () => this.toggle(false);
    this.el.querySelectorAll('[data-side]').forEach((b) => (b.onclick = () => { this.side = b.dataset.side; this.refresh(); }));
    this.el.querySelectorAll('[data-tool]').forEach((b) => (b.onclick = () => { this.tool = b.dataset.tool; this.refresh(); }));
    this.el.querySelectorAll('.he-all').forEach((b) => (b.onclick = () => this.set(this.cells().map(() => b.dataset.v))));

    const cellAt = (e) => {
      const r = this.canvas.getBoundingClientRect(), n = this.n;
      const c = Math.floor(((e.clientX - r.left) / r.width) * n), row = Math.floor(((e.clientY - r.top) / r.height) * n);
      return c >= 0 && c < n && row >= 0 && row < n ? row * n + c : -1;
    };
    let mode = null;
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => {
      const i = cellAt(e);
      if (i < 0) return;
      mode = e.button === 2 || this.tool === 'move' ? '0' : '1';
      this.canvas.setPointerCapture(e.pointerId);
      this.apply(i, mode);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const i = cellAt(e);
      if (i !== this.hover) { this.hover = i; this.draw(); }
      if (mode && i >= 0) this.apply(i, mode);
    });
    this.canvas.addEventListener('pointerup', () => { mode = null; });
    this.canvas.addEventListener('pointerleave', () => { this.hover = -1; this.draw(); });
  }

  apply(i, v) {
    const c = this.cells();
    if (c[i] === v || !this.shown(i)) return;
    c[i] = v;
    this.set(c);
  }

  /** Saves this side's cells and rebuilds the head so the model moves the new way. */
  set(cells) {
    const still = this.app.settings.model.hairStill;
    if (cells.includes('1')) still[this.side] = cells.join(''); else delete still[this.side];
    this.app.avatar.invalidateFaces();
    this.app.save();
    this.draw();
  }

  toggle(force) {
    this.open = force ?? !this.open;
    this.el.style.display = this.open ? 'block' : 'none';
    if (this.open) this.refresh();
  }

  refresh() {
    if (!this.open) return;
    this.el.querySelectorAll('[data-side]').forEach((b) => b.classList.toggle('on', b.dataset.side === this.side));
    this.el.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === this.tool));
    const m = this.app.settings.model;
    const help = this.el.querySelector('.fe-help');
    help.textContent = !m.hair ? t('Hair motion is off, so nothing moves yet (Model → Hair motion).')
      : !m.showOuter ? t('The outer layer is hidden (Model → Outer layer), so there is nothing to move.') : '';
    help.hidden = !help.textContent;
    this.draw();
  }

  draw() {
    if (!this.open) return;
    const { data, scale: s } = this.app.skin, [su, sv] = HEAD_SIDES[this.side], w = 8 * s;
    // Only the outer layer: its empty pixels stay see-through (the checkerboard behind).
    const img = new ImageData(w, w);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const k = ((sv * s + y) * data.width + (32 + su) * s + x) * 4, o = (y * w + x) * 4;
      img.data.set(data.data.subarray(k, k + 4), o);
    }
    const tmp = (this._tmp ||= document.createElement('canvas'));
    tmp.width = tmp.height = w;
    tmp.getContext('2d').putImageData(img, 0, 0);
    const ctx = this.ctx, W = CELL * 8, n = this.n, C = W / n;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, W);
    ctx.drawImage(tmp, 0, 0, W, W);
    const cells = this.cells();
    for (let i = 0; i < n * n; i++) {
      if (cells[i] !== '1' || !this.shown(i)) continue;
      const x = (i % n) * C, y = Math.floor(i / n) * C;
      ctx.fillStyle = 'rgba(230,40,40,0.6)'; ctx.fillRect(x, y, C, C);
      ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, C - 2, C - 2);
    }
    ctx.lineWidth = 1;
    for (let i = 1; i < n; i++) {
      ctx.strokeStyle = i % (n / 8) ? 'rgba(0,0,0,0.18)' : 'rgba(0,0,0,0.35)';
      const x = Math.round(i * C) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, W); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, x); ctx.lineTo(W, x); ctx.stroke();
    }
    if (this.hover >= 0) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.strokeRect((this.hover % n) * C + 1, Math.floor(this.hover / n) * C + 1, C - 2, C - 2);
    }
  }
}
