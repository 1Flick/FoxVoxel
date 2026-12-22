// The floating timeline: recordings list, transport, edit buttons and a canvas with a ruler, a motion
// track and an audio waveform. Drag its top bar to move it, its corner to resize; both are remembered.
// It's a .hud, so H hides it with the rest of the UI. It sits under the settings panel, never over it.
import { clipAt, len, sample, VIDEO_SIZES, videoSize, MAX_VIDEO } from './timeline.js';
import { t } from './i18n.js';

const STORE = 'mcvt.timeline';
const RULER = 18;
const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

export class TimelinePanel {
  constructor(app) {
    this.app = app;
    this.rec = app.rec;
    this.el = Object.assign(document.createElement('div'), { id: 'timeline', className: 'hud' });
    this.el.innerHTML = `
      <div class="tl-bar tl-drag" title="${t('Drag to move')}">
        <b>${t('Timeline')}</b>
        <button data-a="rec" title="${t('Record or stop (hotkey under Recording in the settings panel)')}">● ${t('Record')}</button>
        <button data-a="play" title="${t('Play / pause (Space)')}">▶ ${t('Play')}</button>
        <span class="tl-time"></span>
        <select class="tl-takes" aria-label="${t('Recording')}"></select>
        <input class="tl-name" aria-label="${t('Recording name')}" placeholder="${t('Name')}">
        <button data-a="del" title="${t('Delete this recording')}">${t('Delete')}</button>
        <span class="tl-gap"></span>
        <button data-a="x" title="${t('Hide the timeline')}">✕</button>
      </div>
      <div class="tl-bar">
        <button data-a="split" title="${t('Split the clips at the playhead')}">${t('Split')}</button>
        <button data-a="trimStart" title="${t('Remove everything before the playhead')}">${t('Trim start')}</button>
        <button data-a="trimEnd" title="${t('Remove everything after the playhead')}">${t('Trim end')}</button>
        <button data-a="cut" title="${t('Remove the selected range, or the selected clip (Delete)')}">${t('Delete selection')}</button>
        <button data-a="undo" title="${t('Undo (Ctrl+Z)')}">${t('Undo')}</button>
        <span class="tl-gap"></span>
        <select class="tl-fmt" aria-label="${t('Export format')}"></select>
        <select class="tl-size" aria-label="${t('Video size')}" title="${t('Size of exported videos')}"></select>
        <span class="tl-custom"><input type="number" class="tl-w" min="64" max="${MAX_VIDEO}" step="2" aria-label="${t('Video width')}"> × <input type="number" class="tl-h" min="64" max="${MAX_VIDEO}" step="2" aria-label="${t('Video height')}"></span>
        <button data-a="export">${t('Export')}</button>
        <button data-a="import" title="${t('Load a motion JSON file')}">${t('Import JSON…')}</button>
      </div>
      <canvas></canvas>
      <div class="tl-hint">${t('Drag the ruler to scrub · drag on a track to select a range · drag a clip to move it · scroll to zoom, Shift+scroll to pan')}</div>`;
    document.body.append(this.el);
    const q = (s) => this.el.querySelector(s);
    this.canvas = q('canvas'); this.takes = q('.tl-takes'); this.name = q('.tl-name'); this.timeEl = q('.tl-time'); this.fmt = q('.tl-fmt');
    this.file = Object.assign(document.createElement('input'), { type: 'file', accept: 'application/json,.json', hidden: true });
    this.el.append(this.file);

    const r = this.rec, act = {
      rec: () => r.toggleRecord(), play: () => r.togglePlay(), del: () => r.remove(), x: () => this.show(false),
      split: () => r.split(), trimStart: () => r.trimStart(), trimEnd: () => r.trimEnd(), cut: () => this.deleteSelection(), undo: () => r.undo(),
      export: () => r.export(this.fmt.value), import: () => this.file.click(),
    };
    this.el.addEventListener('click', (e) => { const a = e.target.closest('button')?.dataset.a; if (a) act[a](); });
    this.takes.onchange = () => r.select(this.takes.value);
    this.name.onchange = () => r.rename(this.name.value);
    this.file.onchange = async () => {
      const f = this.file.files[0]; this.file.value = '';
      if (!f) return;
      try { if (f.size > 100e6) throw new Error(t('too big')); await r.importJson(JSON.parse(await f.text()), f.name.replace(/\.json$/i, '')); }
      catch (e) { this.app.toast(t('Could not import: {error}', { error: e.message }), true); }
    };
    this.fmt.innerHTML = r.formats.map(([label, v]) => `<option value="${v}">${label}</option>`).join('');
    // Video size: saved with the settings. Only videos use it, so it hides for WAV and JSON.
    const rs = () => this.app.settings.recording, size = q('.tl-size'), w = q('.tl-w'), h = q('.tl-h');
    size.innerHTML = VIDEO_SIZES.map(([label, v]) => `<option value="${v}">${t(label)}</option>`).join('');
    this.showSize = () => {
      const video = !['wav', 'json'].includes(this.fmt.value), custom = rs().size === 'custom';
      size.value = rs().size; w.value = rs().width; h.value = rs().height;
      size.hidden = !video; q('.tl-custom').hidden = !video || !custom;
    };
    const setSize = () => {
      rs().size = size.value;
      if (size.value === 'custom') [rs().width, rs().height] = videoSize({ size: 'custom', width: w.value, height: h.value });
      this.showSize(); this.app.save();
    };
    size.onchange = w.onchange = h.onchange = setSize;
    this.fmt.onchange = this.showSize;
    this.showSize();

    this.px = 50; this.x0 = 0;   // zoom (pixels a second) and scroll (second at the left edge)
    this.sel = null; this.clip = -1; this.drag = null;
    this.setupMove();
    this.setupCanvas();
    window.addEventListener('keydown', (e) => this.key(e));
    r.onChange = () => this.refresh();
    const saved = this.saved();
    this.show(!!saved.open);
  }

  saved() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } }
  remember(patch) { try { localStorage.setItem(STORE, JSON.stringify({ ...this.saved(), ...patch })); } catch { /* storage blocked */ } }

  show(v = !this.open) {
    this.open = v;
    this.el.style.display = v ? 'flex' : 'none';
    this.remember({ open: v });
    if (v) { this.place(); this.fit(); this.refresh(); this.loop(); }
  }

  /** Back where it was left, kept on screen (the window may have shrunk since). */
  place() {
    const s = this.saved(), el = this.el;
    if (s.w) { el.style.width = `${s.w}px`; el.style.height = `${s.h}px`; }
    const w = el.offsetWidth, h = el.offsetHeight;
    const x = s.x ?? 12, y = s.y ?? innerHeight - h - 12;
    el.style.left = `${Math.max(0, Math.min(innerWidth - Math.min(w, 120), x))}px`;
    el.style.top = `${Math.max(0, Math.min(innerHeight - 40, y))}px`;
  }

  setupMove() {
    let from = null;
    const bar = this.el.querySelector('.tl-drag');
    bar.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, select')) return;
      from = { x: e.clientX - this.el.offsetLeft, y: e.clientY - this.el.offsetTop };
      bar.setPointerCapture(e.pointerId);
    });
    bar.addEventListener('pointermove', (e) => {
      if (!from) return;
      this.el.style.left = `${Math.max(0, Math.min(innerWidth - 120, e.clientX - from.x))}px`;
      this.el.style.top = `${Math.max(0, Math.min(innerHeight - 40, e.clientY - from.y))}px`;
    });
    bar.addEventListener('pointerup', () => { if (from) this.remember({ x: this.el.offsetLeft, y: this.el.offsetTop }); from = null; });
    // CSS resize: both. Remember the size, and redraw the canvas at its new size.
    new ResizeObserver(() => {
      if (!this.open) return;
      const c = this.canvas, d = devicePixelRatio;
      c.width = c.clientWidth * d; c.height = c.clientHeight * d;
      this.remember({ w: this.el.offsetWidth, h: this.el.offsetHeight });
      this.dirty = true;
    }).observe(this.el);
  }

  // ---------------------------------------------------------------- canvas
  timeAt(x) { return Math.max(0, this.x0 + x / this.px); }
  fit() { this.px = Math.max(2, (this.canvas.clientWidth - 20) / Math.max(1, this.rec.duration)); this.x0 = 0; this.dirty = true; }

  setupCanvas() {
    const c = this.canvas, r = this.rec;
    c.addEventListener('pointerdown', (e) => {
      if (!r.take || r.exporting) return;
      c.setPointerCapture(e.pointerId);
      const t = this.timeAt(e.offsetX), hit = clipAt(r.take.clips, t);
      if (e.offsetY < RULER) { this.drag = { mode: 'scrub' }; r.scrub = true; r.seek(t); }
      else if (hit) this.drag = { mode: 'move', i: hit.i, grab: t - r.take.clips[hit.i].at, x: e.offsetX, at: null };
      else { this.drag = { mode: 'select' }; this.sel = [t, t]; this.clip = -1; }
      this.dirty = true;
    });
    c.addEventListener('pointermove', (e) => {
      const d = this.drag, t = this.timeAt(e.offsetX);
      if (!d) return;
      if (d.mode === 'scrub') r.seek(t);
      if (d.mode === 'select') this.sel[1] = t;
      if (d.mode === 'move' && (d.at !== null || Math.abs(e.offsetX - d.x) > 3)) d.at = Math.max(0, t - d.grab);
      this.dirty = true;
    });
    c.addEventListener('pointerup', (e) => {
      const d = this.drag, t = this.timeAt(e.offsetX);
      this.drag = null; r.scrub = false;
      if (d?.mode === 'move') {
        if (d.at !== null) { r.moveClip(d.i, d.at); this.clip = r.take.clips.length - 1; }
        else { this.clip = d.i; this.sel = null; r.seek(t); }
      }
      if (d?.mode === 'select' && Math.abs(this.sel[1] - this.sel[0]) * this.px < 4) { this.sel = null; r.seek(t); }
      this.dirty = true;
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.x0 += (e.deltaX || e.deltaY) / this.px;
      else { const t = this.timeAt(e.offsetX); this.px = Math.max(2, Math.min(2000, this.px * Math.exp(-e.deltaY * 0.002))); this.x0 = t - e.offsetX / this.px; }
      this.x0 = Math.max(0, this.x0);
      this.dirty = true;
    }, { passive: false });
  }

  deleteSelection() {
    if (this.sel) this.rec.cutRange(...this.sel);
    else if (this.clip >= 0) this.rec.removeClip(this.clip);
    else this.app.toast(t('Drag on the timeline to select a range, or click a clip first'), true);
    this.sel = null; this.clip = -1;
  }

  key(e) {
    if (!this.open || e.target.closest?.('input, select, textarea, button')) return;
    if (e.code === 'Space') { e.preventDefault(); this.rec.togglePlay(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); this.rec.undo(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && (this.sel || this.clip >= 0)) this.deleteSelection();
  }

  /** Buttons, list and labels after any change. */
  refresh() {
    const r = this.rec, q = (a) => this.el.querySelector(`[data-a="${a}"]`);
    q('rec').textContent = r.recording ? `■ ${t('Stop')}` : `● ${t('Record')}`;
    q('rec').classList.toggle('on', r.recording);
    q('play').textContent = r.playing ? `❚❚ ${t('Pause')}` : `▶ ${t('Play')}`;
    this.el.classList.toggle('busy', r.exporting || r.recording);
    // Names are typed by the user: textContent, never innerHTML.
    this.takes.replaceChildren(...r.takes.map((tk) => Object.assign(document.createElement('option'), { value: tk.id, textContent: tk.name, selected: tk === r.take })));
    if (!r.takes.length) this.takes.append(Object.assign(document.createElement('option'), { textContent: t('No recordings yet') }));
    this.name.value = r.take?.name || '';
    if (r.take?.id !== this._shown) { this._shown = r.take?.id; this.sel = null; this.clip = -1; this.fit(); }
    if (this.clip >= (r.take?.clips.length ?? 0)) this.clip = -1;
    this.app.recButton?.(r.recording);
    this.dirty = true;
  }

  loop() {
    if (!this.open || this._raf) return;
    const tick = () => {
      this._raf = this.open ? requestAnimationFrame(tick) : 0;
      if (this.rec.playing || this.rec.recording || this.dirty) this.draw();
    };
    tick();
  }

  draw() {
    this.dirty = false;
    const r = this.rec, c = this.canvas, g = c.getContext('2d'), d = devicePixelRatio;
    const W = c.clientWidth, H = c.clientHeight, now = r.time();
    this.timeEl.textContent = r.recording ? `● ${t('REC')} ${fmt((performance.now() - (r.t0 ?? performance.now())) / 1000)}` : `${fmt(now)} / ${fmt(r.duration)}`;
    // Keep the playhead in view while playing.
    if (r.playing && (now < this.x0 || now > this.x0 + W / this.px)) this.x0 = now;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, W, H);
    const X = (s) => (s - this.x0) * this.px, mH = Math.round((H - RULER) * 0.45), aY = RULER + mH;
    // Ruler: a step that leaves room for its labels.
    g.fillStyle = '#0f1117'; g.fillRect(0, 0, W, RULER);
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * this.px >= 60) || 600;
    g.font = '10px ui-monospace, Consolas, monospace'; g.fillStyle = '#9aa1b2'; g.strokeStyle = '#3a4152';
    for (let at = Math.floor(this.x0 / step) * step; X(at) < W; at += step) {
      g.fillRect(X(at), RULER - 5, 1, 5);
      g.fillText(step < 1 ? fmt(at) : fmt(at).replace(/\.0$/, ''), X(at) + 3, 11);
    }
    g.fillStyle = '#ffffff08'; g.fillRect(0, aY, W, 1);
    const take = r.take;
    if (!take) {
      const key = this.app.settings.recording.key;
      g.fillStyle = '#9aa1b2';
      g.fillText(r.recording ? t('Recording…') : key ? t('Press ● Record (or {key}) to record your motion and mic', { key }) : t('Press ● Record to record your motion and mic'), 10, RULER + 24);
      return;
    }
    // Clips (later ones on top), and the one being dragged where it would land.
    const clips = take.clips.map((cl, i) => (this.drag?.mode === 'move' && this.drag.at !== null && this.drag.i === i ? { ...cl, at: this.drag.at } : cl));
    clips.forEach((cl, i) => {
      const x = X(cl.at), w = len(cl) * this.px, on = i === this.clip || (this.drag?.mode === 'move' && this.drag.i === i);
      g.fillStyle = '#1f5f56'; g.fillRect(x, RULER + 2, w, mH - 4);
      g.fillStyle = '#2a3550'; g.fillRect(x, aY + 2, w, H - aY - 4);
      g.strokeStyle = on ? '#7fd4c4' : '#0f1117'; g.lineWidth = on ? 2 : 1;
      g.strokeRect(x + 0.5, RULER + 2.5, w - 1, H - RULER - 5);
      // Motion: the head turn over time.
      g.strokeStyle = '#a8f0e2'; g.lineWidth = 1; g.beginPath();
      for (let px = Math.max(0, x); px < Math.min(W, x + w); px += 2) {
        const p = sample(take.frames, cl.in + (px - x) / this.px), y = RULER + mH / 2 - (p?.headYaw || 0) * mH * 0.6;
        if (px <= Math.max(0, x)) g.moveTo(px, y); else g.lineTo(px, y);
      }
      g.stroke();
    });
    // Audio: the edited sound's peaks per pixel column.
    const snd = r.edited();
    if (snd) {
      const mid = (aY + H) / 2, amp = (H - aY) / 2 - 3, rate = r.rate;
      g.fillStyle = '#8fb3ff';
      for (let px = 0; px < W; px++) {
        const a = Math.floor(this.timeAt(px) * rate), b = Math.min(snd.pcm.length, Math.floor(this.timeAt(px + 1) * rate));
        let peak = 0;
        for (let i = a; i < b; i += Math.max(1, ((b - a) / 200) | 0)) peak = Math.max(peak, Math.abs(snd.pcm[i]));
        if (peak) g.fillRect(px, mid - peak * amp, 1, Math.max(1, peak * amp * 2));
      }
    }
    const motion = t('Motion'), audio = snd ? t('Audio') : t('Audio (none)');   // labels on a dark tab as wide as the text
    g.fillStyle = '#000a'; g.fillRect(2, RULER + 3, g.measureText(motion).width + 8, 13); g.fillRect(2, aY + 3, g.measureText(audio).width + 8, 13);
    g.fillStyle = '#ffffffcc';
    g.fillText(motion, 6, RULER + 13); g.fillText(audio, 6, aY + 13);
    // Emotes: a marker with the emote's name where it plays (on top of the motion track).
    const names = Object.fromEntries(this.app.settings.emotes.list.map((e) => [e.id, t(e.name)]));
    g.font = '10px system-ui, sans-serif';
    for (const e of r.placedEmotes()) {
      const x = Math.round(X(e.at));
      if (x < -60 || x > W) continue;
      const label = names[e.id] || t('(deleted)');
      g.fillStyle = '#ffd23f'; g.fillRect(x, RULER + 2, 2, mH - 4);
      g.beginPath(); g.moveTo(x - 4, RULER + 2); g.lineTo(x + 6, RULER + 2); g.lineTo(x + 1, RULER + 8); g.fill();
      g.fillStyle = '#000b'; g.fillRect(x + 4, RULER + mH - 17, g.measureText(label).width + 6, 13);
      g.fillStyle = '#ffd23f'; g.fillText(label, x + 7, RULER + mH - 7);
    }
    if (this.sel) { g.fillStyle = '#ffffff22'; g.fillRect(X(Math.min(...this.sel)), RULER, Math.abs(this.sel[1] - this.sel[0]) * this.px, H - RULER); }
    g.fillStyle = '#ff5d6c'; g.fillRect(Math.round(X(now)), 0, 2, H);
  }
}
