// Emote editor: paint (or upload) an emote's picture, and set where it shows, how big, how long and how it moves.
// Laid out like the face editor (editor.js) and shares its styles.
import { SPOTS, ANIMS, MAX_N, SIZES, newEmote, defaultEmote, sizeOf, center, drawPicture } from './emotes.js';
const MAX_PICTURE = 40000, MAX_PICTURES = 120000;   // characters of picture data: one emote, and all of them
import { ask } from './dialog.js';
import { t } from './i18n.js';

const W = 272;   // canvas size on screen
const SWATCHES = ['#000000', '#ffffff', '#e8314a', '#ff8a3d', '#ffd23f', '#5ed16a', '#4aa8ff', '#8f7bff', '#ff7ac8', '#8a5a3c'];
const num = (cls, label, min, max, step) => `<label>${label} <input type="number" class="${cls}" min="${min}" max="${max}" step="${step}"></label>`;

export class EmoteEditor {
  constructor(app) {
    this.app = app;
    this.open = false;
    this.id = null;
    this.tool = 'pencil';
    this.color = '#e8314a';
    this.el = document.createElement('div');
    this.el.id = 'emote-editor';
    this.el.className = 'hud';
    this.el.innerHTML = `
      <div class="fe-head"><b>${t('Emote editor')}</b><span class="fe-sub">${t('pop up by your head')}</span><button class="fe-x" title="${t('Close')}">x</button></div>
      <div class="fe-row"><select class="ee-pick" aria-label="${t('Emote')}"></select><button class="ee-new">${t('New')}</button><button class="ee-del">${t('Delete')}</button><button class="ee-reset" title="${t('Put this built-in emote back the way it came')}">${t('Reset')}</button></div>
      <div class="fe-row"><label>${t('Name')} <input type="text" class="ee-name" maxlength="24"></label><button class="ee-play">${t('Play')}</button></div>
      <div class="fe-canvas-wrap"><canvas width="${W}" height="${W}"></canvas></div>
      <div class="fe-tools">
        <button data-tool="pencil" title="${t('Paint (left click)')}">${t('Paint')}</button>
        <button data-tool="erase" title="${t('Erase (right click)')}">${t('Erase')}</button>
        <button data-tool="pick" title="${t('Pick a colour (Alt + click)')}">${t('Pick')}</button>
        <button data-tool="center" title="${t("Click where the emote is centred: where it's placed, and what it grows from. Click near a corner to centre it between pixels")}">${t('Center')}</button>
        <input type="color" class="fe-color" title="${t('Paint colour')}">
      </div>
      <div class="fe-swatches">${SWATCHES.map((c) => `<button style="background:${c}" data-c="${c}" title="${c}"></button>`).join('')}</div>
      <div class="fe-row"><button class="ee-clear">${t('Clear')}</button><label>${t('Grid')} <select class="ee-n"></select></label><button class="ee-up">${t('Upload PNG…')}</button><input type="file" class="ee-file" accept="image/*" hidden></div>
      <div class="fe-row"><label>${t('Shows')} <select class="ee-spot"><option value="above">${t('Above the head')}</option><option value="left">${t('Top left corner')}</option><option value="right">${t('Top right corner')}</option><option value="custom">${t('Custom')}</option></select></label></div>
      <div class="fe-row">${num('ee-x', 'X', -40, 40, 0.5)}${num('ee-y', 'Y', -20, 60, 0.5)}${num('ee-z', 'Z', -40, 40, 0.5)}</div>
      <div class="fe-row">${num('ee-size', t('Size'), 1, 40, 0.5)}${num('ee-duration', t('Seconds'), 0.3, 30, 0.1)}</div>
      <div class="fe-row"><label>${t('Animation')} <select class="ee-anim">${Object.entries(ANIMS).map(([k, v]) => `<option value="${v}">${t(k)}</option>`).join('')}</select></label>
        <label title="${t('On: shows alongside other emotes. Off: replaces whatever is showing.')}"><input type="checkbox" class="ee-stack"> ${t('Stack')}</label></div>
      <p class="fe-hint">${t('Left click paints, right click erases, Alt + click picks a colour. Scroll to zoom, middle-drag to move around. X, Y and Z are in skin pixels from the bottom of the head (its top is at Y 8). Set its key under Emotes → Hotkeys.')}</p>`;
    document.body.appendChild(this.el);
    this.canvas = this.el.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.bind();
  }

  get emotes() { return this.app.settings.emotes; }
  get emote() { return this.emotes.list.find((e) => e.id === this.id); }
  q(s) { return this.el.querySelector(s); }

  bind() {
    const q = (s) => this.q(s);
    q('.fe-x').onclick = () => this.toggle(false);
    q('.ee-pick').onchange = (e) => { this.id = e.target.value; this.refresh(); this.play(); };
    q('.ee-new').onclick = () => this.create();
    q('.ee-del').onclick = async () => {
      const e = this.emote;
      if (!e || !(await ask(t('Delete the "{name}" emote? This can\'t be undone.', { name: t(e.name) }), { ok: t('Delete'), danger: true }))) return;
      this.emotes.list.splice(this.emotes.list.indexOf(e), 1);
      delete this.emotes.keys[e.id];
      this.id = this.emotes.list[0]?.id ?? null;
      this.changed(true);
    };
    q('.ee-reset').onclick = async () => {
      const e = this.emote, d = e && defaultEmote(e.id);
      if (!d || !(await ask(t('Reset "{name}" to how it came? Your changes to its picture and settings will be lost.', { name: t(e.name) }), { ok: t('Reset'), danger: true }))) return;
      this.emotes.list[this.emotes.list.indexOf(e)] = d;   // its key stays: keys are set under Change keys
      this.changed(true);
    };
    q('.ee-play').onclick = () => this.play();
    q('.ee-name').onchange = (ev) => { if (this.emote) { this.emote.name = ev.target.value.trim() || t('Emote'); this.changed(true); } };
    this.el.querySelectorAll('[data-tool]').forEach((b) => (b.onclick = () => { this.tool = b.dataset.tool; this.refreshTools(); }));
    this.el.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { this.color = b.dataset.c; this.tool = 'pencil'; this.refreshTools(); }));
    q('.fe-color').oninput = (e) => { this.color = e.target.value; this.tool = 'pencil'; this.refreshTools(); };
    q('.ee-clear').onclick = () => { if (!this.emote) return; this.picCtx.clearRect(0, 0, this.pic.width, this.pic.height); this.commit(); };
    q('.ee-n').onchange = (ev) => this.resize(+ev.target.value);
    q('.ee-up').onclick = () => q('.ee-file').click();
    q('.ee-file').onchange = (e) => { const f = e.target.files[0]; if (f) this.upload(f); e.target.value = ''; };
    q('.ee-spot').onchange = (ev) => {
      const e = this.emote, v = ev.target.value;
      if (!e) return;
      e.spot = v;
      if (SPOTS[v]) [e.x, e.y, e.z] = SPOTS[v];
      this.changed(false, true);
    };
    for (const k of ['x', 'y', 'z', 'size', 'duration']) {
      q(`.ee-${k}`).onchange = (ev) => {
        const e = this.emote, el = ev.target, v = +el.value;
        if (!e) return;
        if (Number.isFinite(v)) e[k] = Math.min(+el.max, Math.max(+el.min, v));
        if ('xyz'.includes(k)) e.spot = 'custom';
        this.changed(false, true);
      };
    }
    q('.ee-anim').onchange = (ev) => { if (this.emote) { this.emote.anim = ev.target.value; this.changed(false, true); } };
    q('.ee-stack').onchange = (ev) => { if (this.emote) { this.emote.stack = ev.target.checked; this.changed(); } };

    // The view: zoom 1 shows the whole picture; ox, oy is the pixel at its top left.
    const cellAt = (ev) => {
      const r = this.canvas.getBoundingClientRect(), vis = this.pic.width / this.zoom;
      return [this.ox + ((ev.clientX - r.left) / r.width) * vis, this.oy + ((ev.clientY - r.top) / r.height) * vis];
    };
    let mode = null, last = null, pan = null;
    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    this.canvas.addEventListener('mousedown', (ev) => { if (ev.button === 1) ev.preventDefault(); });   // no autoscroll on middle-drag
    this.canvas.addEventListener('pointerdown', (ev) => {
      const e = this.emote;
      if (!e) return;
      this.canvas.setPointerCapture(ev.pointerId);
      if (ev.button === 1) { ev.preventDefault(); pan = { x: ev.clientX, y: ev.clientY, ox: this.ox, oy: this.oy }; return; }
      const [u, v] = cellAt(ev), x = Math.floor(u), y = Math.floor(v), n = this.pic.width;
      if (x < 0 || y < 0 || x >= n || y >= n) return;
      if (this.tool === 'center') {
        // Snaps to half pixels: a pixel's middle, the edge between two, or the corner between four.
        const snap = (t) => Math.min(n, Math.max(0, Math.round(t * 2) / 2));
        e.cx = snap(u); e.cy = snap(v);
        this.changed(false, true);
        return;
      }
      if (ev.altKey || this.tool === 'pick') {
        const d = this.picCtx.getImageData(x, y, 1, 1).data;
        if (d[3] >= 128) { this.color = '#' + [0, 1, 2].map((i) => d[i].toString(16).padStart(2, '0')).join(''); this.tool = 'pencil'; this.refreshTools(); }
        return;
      }
      mode = ev.button === 2 || this.tool === 'erase' ? 'erase' : 'paint';
      last = [x, y];
      this.paint(x, y, mode);
    });
    this.canvas.addEventListener('pointermove', (ev) => {
      if (pan) {
        const r = this.canvas.getBoundingClientRect(), k = this.pic.width / this.zoom / r.width;
        this.view(pan.ox - (ev.clientX - pan.x) * k, pan.oy - (ev.clientY - pan.y) * k);
        return;
      }
      if (!mode) return;
      const [u, v] = cellAt(ev), x = Math.floor(u), y = Math.floor(v);
      // Fill in the pixels between pointer events, so a quick stroke is a line, not dots.
      const steps = Math.max(Math.abs(x - last[0]), Math.abs(y - last[1]));
      for (let i = 1; i <= steps; i++) this.paint(Math.round(last[0] + ((x - last[0]) * i) / steps), Math.round(last[1] + ((y - last[1]) * i) / steps), mode);
      last = [x, y];
    });
    const end = () => { pan = null; if (mode) { this.commit(); this.play(); } mode = null; };   // save, and show the new picture on the model
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
    // Scroll zooms in and out around the pointer: from the whole picture to 8 pixels across.
    this.canvas.addEventListener('wheel', (ev) => {
      if (!this.emote) return;
      ev.preventDefault();
      const r = this.canvas.getBoundingClientRect(), fx = (ev.clientX - r.left) / r.width, fy = (ev.clientY - r.top) / r.height;
      const n = this.pic.width, [u, v] = cellAt(ev);
      this.zoom = Math.min(Math.max(1, n / 8), Math.max(1, this.zoom * 1.002 ** -ev.deltaY));
      const vis = n / this.zoom;
      this.view(u - fx * vis, v - fy * vis);
    }, { passive: false });
  }

  /** Move the view to (ox, oy), kept inside the picture. */
  view(ox, oy) {
    const max = this.pic.width - this.pic.width / this.zoom;
    this.ox = Math.min(max, Math.max(0, ox));
    this.oy = Math.min(max, Math.max(0, oy));
    this.draw();
  }

  /** The working copy of the selected emote's picture, painted on directly and saved by commit(). */
  loadPic() {
    const e = this.emote;
    this.pic = document.createElement('canvas');
    this.pic.width = this.pic.height = e ? sizeOf(e) : 16;
    this.pic.def = e;
    this.picCtx = this.pic.getContext('2d', { willReadFrequently: true });
    this.zoom = 1; this.ox = this.oy = 0;
    if (e) drawPicture(this.picCtx, e, () => this.draw());
  }

  paint(x, y, mode) {
    const n = this.pic.width;
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    if (mode === 'erase') this.picCtx.clearRect(x, y, 1, 1);
    else { this.picCtx.fillStyle = this.color; this.picCtx.fillRect(x, y, 1, 1); }
    this.draw();
  }

  /** Save the working picture into the emote, as a PNG (small even at 512×512). */
  commit() {
    const e = this.emote;
    if (!e) return;
    e.n = this.pic.width;
    e.img = this.pic.toDataURL('image/png');
    delete e.pixels;
    this.changed();
  }

  /** A new grid size: the picture is scaled (pixels stay square), and so is its centre. */
  async resize(n) {
    const e = this.emote, old = this.pic;
    if (!e || n === old.width) return;
    if (n < old.width && !(await ask(t("Shrink \"{name}\" to {size}? Detail that doesn't fit is lost.", { name: t(e.name), size: `${n}×${n}` }), { ok: t('Shrink'), danger: true }))) return this.refresh();
    const [cx, cy] = center(e), k = n / old.width;
    this.setPic(old, n, false);
    if (e.cx !== undefined) { e.cx = cx * k; e.cy = cy * k; }
    this.commit();
    this.refresh();
  }

  /** Make an n×n picture from an image or canvas, scaled to fit and centred. smooth: soften when shrinking a photo. */
  setPic(src, n, smooth) {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const ctx = c.getContext('2d', { willReadFrequently: true }), k = n / Math.max(src.width, src.height);
    ctx.imageSmoothingEnabled = smooth && k < 1;   // pixel art stays crisp
    const w = Math.round(src.width * k), h = Math.round(src.height * k);
    ctx.drawImage(src, Math.floor((n - w) / 2), Math.floor((n - h) / 2), w, h);
    c.def = this.emote;
    this.pic = c; this.picCtx = ctx;
    this.zoom = 1; this.ox = this.oy = 0;
  }

  /** An image file becomes the emote's picture, as many pixels as it has, up to 512×512. */
  async upload(file) {
    const e = this.emote;
    if (!e) return;
    const before = [this.pic, this.picCtx, this.zoom, this.ox, this.oy];
    try {
      const img = await createImageBitmap(file);
      let n = Math.max(4, Math.min(MAX_N, Math.max(img.width, img.height)));
      this.setPic(img, n, true);
      // Pictures travel inside the settings (to OBS, and through the hosted site's relay, capped at 200,000 characters):
      // a photo is made smaller until it fits, and all emote pictures together have a limit.
      while (this.pic.toDataURL('image/png').length > MAX_PICTURE && n > 16) this.setPic(img, (n = Math.max(16, n >> 1)), true);
      const size = this.pic.toDataURL('image/png').length, others = this.app.settings.emotes.list.reduce((a, x) => a + (x !== e ? x.img?.length || 0 : 0), 0);
      if (size > MAX_PICTURE || others + size > MAX_PICTURES) throw new Error(size > MAX_PICTURE ? t('it has too much detail, even made smaller') : t('the emote pictures are too big together. Delete or simplify another uploaded emote first'));
      if (n < Math.max(img.width, img.height) && n < MAX_N) this.app.toast(t('The picture was made smaller ({size}) so it can be sent to OBS', { size: `${n}×${n}` }));
      delete e.cx; delete e.cy;   // a new picture: centred in the middle again
      this.commit();
      this.refresh();
      this.play();
    } catch (err) {
      [this.pic, this.picCtx, this.zoom, this.ox, this.oy] = before;   // the picture it had
      this.refresh();
      this.app.toast(t('Could not use that image: {error}', { error: err.message }), true);
    }
  }

  /** A new blank emote, opened in the editor (the editor's New, and + in the Emotes grid). */
  create() {
    const e = newEmote(`e${Date.now().toString(36)}`, t('Emote {n}', { n: this.emotes.list.length + 1 }));
    this.emotes.list.push(e);
    this.emotes.keys[e.id] = '';
    this.id = e.id;
    this.toggle(true);
    this.changed(true);
  }

  /** Preview on this screen only (the emote's key or panel button also shows it in OBS). */
  play() { if (this.emote) this.app.emotes.play(this.emote, performance.now()); }

  /** listChanged: names or emotes changed, so the panel buttons and the pose bar are rebuilt. replay: show it again with the new settings. */
  changed(listChanged = false, replay = false) {
    this.app.save();
    if (listChanged) { this.app.renderEmotes(); this.refresh(); } else this.draw();
    if (replay || listChanged) this.play();
  }

  toggle(force) {
    this.open = force ?? !this.open;
    this.el.style.display = this.open ? 'block' : 'none';
    if (this.open) this.refresh();
  }

  refresh() {
    if (!this.open) return;
    const list = this.emotes.list;
    if (!this.emote) this.id = list[0]?.id ?? null;
    this.q('.ee-pick').replaceChildren(...list.map((e) => new Option(t(e.name), e.id, false, e.id === this.id)));   // names as text, never HTML
    const e = this.emote;
    this.q('.ee-reset').hidden = !e || !defaultEmote(e.id);   // only built-in emotes have something to go back to
    if (!this.pic || this.pic.def !== e) this.loadPic();
    const n = this.pic.width;
    this.q('.ee-n').replaceChildren(...[...new Set([...SIZES, n])].sort((a, b) => a - b).map((v) => new Option(`${v}×${v}`, v, false, v === n)));
    for (const s of ['.ee-n', '.ee-del', '.ee-play', '.ee-clear', '.ee-up', '.ee-name', '.ee-spot', '.ee-anim', '.ee-stack', '.ee-x', '.ee-y', '.ee-z', '.ee-size', '.ee-duration']) this.q(s).disabled = !e;
    if (e) {
      this.q('.ee-name').value = t(e.name);
      this.q('.ee-spot').value = SPOTS[e.spot] ? e.spot : 'custom';
      for (const k of ['x', 'y', 'z', 'size', 'duration']) this.q(`.ee-${k}`).value = e[k];
      this.q('.ee-anim').value = e.anim;
      this.q('.ee-stack').checked = !!e.stack;
    }
    this.refreshTools();
    this.draw();
  }

  refreshTools() {
    this.el.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === this.tool));
    this.q('.fe-color').value = this.color;
    this.draw();   // the centre mark brightens while Center is on
  }

  draw() {
    if (!this.open) return;
    const ctx = this.ctx, e = this.emote;
    ctx.clearRect(0, 0, W, W);
    if (!e || !this.pic) return;
    const n = this.pic.width, vis = n / this.zoom, C = W / vis;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.pic, this.ox, this.oy, vis, vis, 0, 0, W, W);
    if (C >= 5) {   // grid lines once pixels are big enough to see them
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = Math.ceil(this.ox); i < this.ox + vis; i++) { const x = Math.round((i - this.ox) * C) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, W); }
      for (let i = Math.ceil(this.oy); i < this.oy + vis; i++) { const y = Math.round((i - this.oy) * C) + 0.5; ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();
    }
    // The centre: a crosshair, brighter while the Center tool is on.
    const [cx, cy] = center(e), x = (cx - this.ox) * C, y = (cy - this.oy) * C;
    ctx.strokeStyle = this.tool === 'center' ? 'rgba(127,212,196,0.95)' : 'rgba(127,212,196,0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x - 9, y); ctx.lineTo(x + 9, y); ctx.moveTo(x, y - 9); ctx.lineTo(x, y + 9); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.stroke();
  }
}
