// Recordings: the avatar's final pose every frame (packPose, the same stream OBS gets) plus the mic.
// Kept in IndexedDB, played back through the avatar (so OBS shows it too), edited as clips
// (timeline.js) and exported as video, WAV or motion JSON. Everything stays on this computer.
import * as THREE from 'three';
import { packPose } from './sync.js';
import { ask } from './dialog.js';
import { t } from './i18n.js';
import { tx } from './background.js';
import { duration, clipAt, sample, split, cut, move, flatten, cleanFrame, renderPCM, encodeWAV, videoSize, placeEmotes, cleanEmotes } from './timeline.js';

const KEY = 'rec:';   // IndexedDB keys, next to the background file
// [label, id, file extension, video codec, audio codec, mediabunny output format]
const VIDEO = [[t('Video (MP4)'), 'video/mp4', 'mp4', 'avc', 'aac', 'Mp4OutputFormat'], [t('Video (WebM)'), 'video/webm', 'webm', 'vp9', 'opus', 'WebMOutputFormat']];

/** Save a blob as a file (the browser's download). */
export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const fileName = (name) => name.replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-') || 'recording';
const arm = (a, live) => a ? { q: new THREE.Quaternion().fromArray(a.q), qe: new THREE.Quaternion().fromArray(a.qe), w: a.w, seen: a.seen } : live;

export class Recorder {
  constructor(app) {
    this.app = app;
    this.takes = [];       // { id, name, created, frames, emotes: [{ t, id }] (source seconds), audio: Blob | null, clips }
    this.take = null;      // the one on the timeline
    this.history = [];     // earlier clip lists of this take, for Undo
    this.pos = 0;          // playhead (s) while paused
    this.playing = this.recording = this.scrub = this.exporting = false;
    this.onChange = () => {};
  }

  get ctx() { return (this._ctx ||= new AudioContext()); }
  get out() { return (this._out ||= (() => { const g = this.ctx.createGain(); g.connect(this.ctx.destination); return g; })()); }
  get duration() { return this.take ? duration(this.take.clips) : 0; }
  get formats() {
    return [...(typeof VideoEncoder === 'function' ? VIDEO : []), [t('Audio (WAV)'), 'wav'], [t('Motion data (JSON)'), 'json']];
  }

  async load() {
    const all = await tx('readonly', (s) => s.getAll(IDBKeyRange.bound(KEY, `${KEY}￿`))).catch(() => null);
    this.takes = (all || []).sort((a, b) => a.created - b.created);
    await this.select(this.takes.at(-1)?.id);
  }
  save(take = this.take) {
    return tx('readwrite', (s) => s.put(take, KEY + take.id)).then(() => true, (e) => { this.app.toast(t("Couldn't save the recording: {error}", { error: e?.message || t('the storage is full') }), true); return false; });
  }

  async select(id) {
    this.pause();
    this.take = this.takes.find((t) => t.id === id) || null;
    this.history = []; this.pos = 0; this.pcm = null; this._edited = null;
    if (this.take?.audio) {
      try {
        const b = await this.ctx.decodeAudioData(await this.take.audio.arrayBuffer());
        // Mono: the mic is mono, and it halves the memory.
        const pcm = new Float32Array(b.length);
        for (let c = 0; c < b.numberOfChannels; c++) b.getChannelData(c).forEach((v, i) => { pcm[i] += v / b.numberOfChannels; });
        this.pcm = pcm; this.rate = b.sampleRate;
      } catch (e) { console.warn(e); this.app.toast(t('The sound of this recording could not be read'), true); }
    }
    this.onChange();
  }
  rename(name) { if (!this.take) return; this.take.name = name.trim().slice(0, 60) || this.take.name; this.save(); this.onChange(); }
  async remove() {
    const take = this.take;
    if (!take || !(await ask(t('Delete the recording "{name}"? This can\'t be undone.', { name: take.name }), { ok: t('Delete'), danger: true }))) return;
    await tx('readwrite', (s) => s.delete(KEY + take.id)).catch(() => {});
    this.takes = this.takes.filter((x) => x !== take);
    await this.select(this.takes.at(-1)?.id);
  }
  /** Keeps a new take (shown on the timeline even if it couldn't be stored, so it can still be exported). true: stored. */
  async add(take) {
    this.takes.push(take);
    const ok = await this.save(take);
    await this.select(take.id);
    return ok;
  }

  // ---------------------------------------------------------------- recording
  toggleRecord() { if (this.recording) this.stop(); else this.record(); }
  record() {
    if (this.exporting || this.stopping) return;   // stopping: the last take is still being saved
    this.pause();
    this.frames = []; this.emotes = []; this.chunks = []; this.t0 = null; this.lastT = 0;
    const mic = this.app.mic.running ? this.app.mic.stream : null;
    this.mr = mic && new MediaRecorder(mic);
    if (this.mr) {
      this.mr.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
      this.mr.onstart = () => { this.t0 = performance.now(); };   // poses start with the sound, so they stay in sync
      this.mr.start(1000);
    } else {
      this.t0 = performance.now();
      this.app.toast(t('Recording motion only. Start the microphone to record sound too'));
    }
    this.recording = true;
    this.onChange();
  }
  /** Every frame (main.js): keep the final pose, at most ~80 times a second (a 60 fps cap on a 144 Hz screen draws every 14-21 ms). */
  capture(pose, now) {
    if (!this.recording || this.t0 === null || now - this.lastT < 12) return;
    this.lastT = now;
    const { type, ...p } = packPose(pose);
    this.frames.push({ t: (now - this.t0) / 1000, ...p });
  }
  /** An emote was played (main.js playEmote): while recording, it goes in the take at this moment. */
  noteEmote(id) {
    if (this.recording && this.t0 !== null) this.emotes.push({ t: (performance.now() - this.t0) / 1000, id });
  }
  async stop() {
    if (!this.recording) return;
    this.recording = false; this.stopping = true;
    // This take's data, before any wait: a quick second press may start the next recording meanwhile.
    const end = (performance.now() - (this.t0 ?? performance.now())) / 1000, mr = this.mr, frames = this.frames, emotes = this.emotes, chunks = this.chunks;
    try {
    // The mic may have been stopped mid-take, which already stopped the recorder.
    const audio = mr && await new Promise((r) => {
      const done = () => r(new Blob(chunks, { type: mr.mimeType }));
      if (mr.state === 'inactive') done(); else { mr.onstop = done; mr.stop(); }
    });
    if (frames.length < 2) { this.onChange(); return this.app.toast(t('Nothing was recorded'), true); }
    const n = this.takes.reduce((m, tk) => Math.max(m, +(/^Take (\d+)$/.exec(tk.name)?.[1] || 0)), 0) + 1;
    if (await this.add({ id: Date.now().toString(36), name: `Take ${n}`, created: Date.now(), frames, emotes, audio, clips: [{ in: 0, out: end, at: 0 }] })) this.app.toast(t('Recorded Take {n} ({s} s)', { n, s: end.toFixed(1) }));
    } finally { this.stopping = false; this.onChange(); }
  }

  // ---------------------------------------------------------------- playback
  time() { return this.playing ? Math.min(this.from + this.ctx.currentTime - this.ctxAt, this.duration) : this.pos; }
  togglePlay() { if (this.playing) this.pause(); else this.play(); }
  async play() {
    if (!this.take || this.recording || this.playing) return;
    if (this.pos >= this.duration - 0.01) this.pos = 0;
    await this.ctx.resume();
    const buf = this.edited()?.buffer;
    if (buf) { this.src = this.ctx.createBufferSource(); this.src.buffer = buf; this.src.connect(this.out); this.src.start(0, this.pos); }
    this.from = this.pos; this.ctxAt = this.ctx.currentTime; this.playing = true;   // the audio clock drives the poses
    this.emoteAt = this.pos - 1e-6;   // emotes from here on play (one right at the start too)
    this.onChange();
  }
  pause() {
    if (!this.playing) return;
    this.pos = this.time();
    this.playing = false;
    this.src?.stop(); this.src = null;
    this.onChange();
    this.onEnd?.();
  }
  seek(t) {
    const was = this.playing;
    this.pause();
    this.pos = Math.max(0, Math.min(this.duration, t));
    if (was) this.play(); else this.onChange();
  }
  /** Every frame (main.js): while playing (or scrubbing) the recording replaces the live pose. */
  pose(live) {
    if (this.playing && this.time() >= this.duration) this.pause();
    if (!this.take || !(this.playing || this.scrub)) return live;
    if (this.playing) {
      // The take's emotes whose time came since the last frame (a seek skips the ones it jumps over).
      const now = this.time();
      for (const e of this.placedEmotes()) if (e.at > this.emoteAt && e.at <= now) this.app.playEmote(e.id);
      this.emoteAt = now;
    }
    const hit = clipAt(this.take.clips, this.time()), p = hit && sample(this.take.frames, hit.src);
    if (!p) return live;   // a gap between clips: live tracking
    return { ...live, ...p, t: live.t, legs:p.legs&&{left:arm(p.legs.left,live.legs?.left),right:arm(p.legs.right,live.legs?.right)}, arms: { left: arm(p.arms?.left, live.arms?.left), right: arm(p.arms?.right, live.arms?.right) } };
  }
  /** The take's emotes on the edited timeline, redone when the clips change. */
  placedEmotes() {
    const key = JSON.stringify(this.take.clips);
    if (this._placed?.key !== key || this._placed.take !== this.take) this._placed = { key, take: this.take, list: placeEmotes(this.take.emotes, this.take.clips) };
    return this._placed.list;
  }
  /** The edited sound (mono samples and an AudioBuffer of them), redone when the clips change. */
  edited() {
    if (!this.pcm) return null;
    const key = JSON.stringify(this.take.clips);
    if (this._edited?.key !== key) {
      const pcm = renderPCM(this.pcm, this.rate, this.take.clips), buffer = pcm.length ? this.ctx.createBuffer(1, pcm.length, this.rate) : null;
      buffer?.copyToChannel(pcm, 0);
      this._edited = { key, pcm, buffer };
    }
    return this._edited;
  }

  // ---------------------------------------------------------------- editing
  edit(fn) {
    if (!this.take || this.exporting) return;
    const next = fn(this.take.clips);
    if (JSON.stringify(next) === JSON.stringify(this.take.clips)) return;
    this.pause();
    this.history.push(this.take.clips);
    this.take.clips = next;
    this.pos = Math.min(this.pos, this.duration);
    this.save(); this.onChange();
  }
  undo() {
    if (!this.history.length || this.exporting) return;
    this.pause();
    this.take.clips = this.history.pop();
    this.save(); this.onChange();
  }
  split() { const t = this.time(); this.edit((c) => split(c, t)); }
  trimStart() { const t = this.time(); this.edit((c) => cut(c, 0, t)); this.pos = 0; this.onChange(); }
  trimEnd() { const t = this.time(); this.edit((c) => cut(c, t, Infinity)); }
  cutRange(a, b) { this.edit((c) => cut(c, Math.min(a, b), Math.max(a, b))); }
  removeClip(i) { this.edit((c) => c.filter((_, j) => j !== i)); }
  moveClip(i, at) { this.edit((c) => move(c, i, at)); }

  // ---------------------------------------------------------------- files
  async export(kind) {
    const take = this.take;
    if (!take || this.exporting || this.recording) return;
    const name = fileName(take.name);
    if (kind === 'wav') {
      if (!this.pcm) return this.app.toast(t('This recording has no sound'), true);
      return download(new Blob([encodeWAV(this.edited().pcm, this.rate)], { type: 'audio/wav' }), `${name}.wav`);
    }
    // 'minecraft-vtuber' is the app's file id (see exportSettings); kind tells a motion file from settings.
    if (kind === 'json') return download(new Blob([JSON.stringify({ app: 'minecraft-vtuber', kind: 'motion', version: 1, name: take.name, fps: 60, frames: flatten(take.frames, take.clips), emotes: placeEmotes(take.emotes, take.clips).map((e) => ({ t: +e.at.toFixed(4), id: e.id })) })], { type: 'application/json' }), `${name}.json`);
    const video = VIDEO.find(([, m]) => m === kind);
    if (video) await this.exportVideo(video, `${name}.${video[2]}`);
  }
  /**
   * Plays the edited recording in real time and encodes each frame the 3D view draws, with the edited sound.
   * Not MediaRecorder: it ignores the bitrate asked for and tags the video full-range, which most players and editors
   * show over-saturated. WebCodecs (through mediabunny) gives standard BT.709 video range at the bitrate set here.
   */
  async exportVideo([, , ext, vcodec, acodec, format], name) {
    // Busy from the first moment, before anything loads: a second Export or the record key can't start alongside.
    this.pause();
    this.exporting = true; this.onChange();
    const stage = this.app.stage, canvas = stage.renderer.domElement, scene = stage.scene, hook = scene.onAfterRender;
    let output = null, end = 0;
    try {
      const mb = await import('mediabunny');
      // Rendered at the chosen size while it records; the window's size made even, which encoders and players need.
      stage.setFixedSize(videoSize(this.app.settings.recording) || [canvas.width & ~1, canvas.height & ~1]);
      const { width, height } = canvas, sound = this.edited()?.buffer;
      // About 12 Mbit/s at 1080p (H.264; VP9 needs less for the same picture), scaled with the size so 4K stays sharp.
      const bitrate = Math.round(Math.min(60e6, Math.max(3e6, 12e6 * ((width * height) / (1920 * 1080)) ** 0.95 * (vcodec === 'vp9' ? 0.7 : 1))));
      // Some systems can't make every format (Linux usually has no AAC encoder for MP4 sound): say so before playing.
      if (!(await mb.canEncodeVideo(vcodec, { width, height, bitrate })) || (sound && !(await mb.canEncodeAudio(acodec, { numberOfChannels: 1, sampleRate: sound.sampleRate })))) {
        const vars = { format: ext.toUpperCase(), other: ext === 'mp4' ? 'WebM' : 'MP4' };
        return this.app.toast(sound ? t("This computer can't make {format} videos with sound at this size. Try {other} or a smaller size", vars)
          : t("This computer can't make {format} videos at this size. Try {other} or a smaller size", vars), true);
      }
      const FPS = 30;
      // A background image or video is behind the page's see-through 3D view, not in it: each recorded frame is the
      // background painted on a canvas of its own, then the 3D view over it.
      const sc = this.app.settings.scene, bg = this.app.bg;
      const comp = sc.background === 'image' && bg.hasSource() ? Object.assign(document.createElement('canvas'), { width, height }) : null;
      if (comp) await bg.ready();
      const compose = () => {
        const c = comp.getContext('2d');
        bg.drawTo(c, width, height, sc, height / innerHeight);   // the 3D view keeps its framing by height (vertical field of view)
        c.drawImage(canvas, 0, 0);
      };
      output = new mb.Output({ format: new mb[format](), target: new mb.BufferTarget() });
      const video = new mb.CanvasSource(comp || canvas, { codec: vcodec, quality: new mb.Quality({ bitrate }) });
      output.addVideoTrack(video, { frameRate: FPS });
      const audio = sound && new mb.AudioBufferSource({ codec: acodec, quality: mb.QUALITY_HIGH });
      if (audio) output.addAudioTrack(audio);
      await output.start();
      let next = 0, waiting = 0, encoding = Promise.resolve(), failed = null;
      // After each render: a frame for every 1/30 s slot of the recording's own clock (the sound's) up to now, so they stay
      // in sync at a steady frame rate; a slot no render fell in repeats this picture. At most 4 frames wait for the
      // encoder: one that can't keep up skips ahead instead of piling frames up in memory or drifting from the sound.
      scene.onAfterRender = () => {
        const t = this.time();
        if (!this.playing || failed) return;
        if (t - next > 4 / FPS) next = Math.floor(t * FPS + 1e-6) / FPS;
        if (comp && next <= t + 1e-6 && waiting < 4) compose();   // right after the render, while its picture is there
        while (next <= t + 1e-6 && waiting < 4) {
          const at = next;
          next += 1 / FPS; waiting++;
          encoding = video.add(at, 1 / FPS).catch((e) => { failed ||= e; }).finally(() => { waiting--; });
        }
      };
      this.app.toast(t('Exporting: the recording plays through once. Pause to stop early'));
      this.pos = 0;
      const ended = new Promise((r) => { this.onEnd = r; });
      await this.play();
      if (this.playing) await ended;   // play() can refuse (no take): don't wait for an end that never comes
      this.onEnd = null;
      scene.onAfterRender = hook;
      end = this.pos;   // where it stopped: the end, or earlier if paused
      await encoding;
      if (failed) throw failed;
      const len = audio ? Math.min(sound.length, Math.round(end * sound.sampleRate)) : 0;
      if (len > 0) {   // the sound up to where the picture stops
        const cut = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sound.sampleRate });
        cut.copyToChannel(sound.getChannelData(0).subarray(0, len), 0);
        await audio.add(cut);
      }
      await output.finalize();
      download(new Blob([output.target.buffer], { type: `video/${ext}` }), name);
    } catch (e) {
      if (output && output.state !== 'finalized') await output.cancel().catch(() => {});
      this.app.toast(t('Could not export the video: {error}', { error: e.message }), true);
    } finally {
      this.onEnd = null;
      scene.onAfterRender = hook;
      stage.setFixedSize(null);   // back to filling the window, even if it failed
      this.exporting = false; this.onChange();
    }
  }
  /** A motion JSON file (export above): a new recording without sound. */
  async importJson(json, file = 'Imported') {
    const frames = (Array.isArray(json?.frames) ? json.frames : []).map(cleanFrame).filter(Boolean).sort((a, b) => a.t - b.t);
    if (frames.length < 2) return this.app.toast(t('Could not import: that file has no motion in it'), true);
    await this.add({ id: Date.now().toString(36), name: String(json.name || file).slice(0, 60), created: Date.now(), frames, emotes: cleanEmotes(json.emotes), audio: null, clips: [{ in: 0, out: frames.at(-1).t, at: 0 }] });
    this.app.timeline?.show(true);
    this.app.toast(t('Imported {name}', { name: this.take.name }));
  }
}
