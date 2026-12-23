import * as THREE from 'three';
import { Stage, CAMERA_PRESETS, headTurn, anchorView, placeView } from './scene.js';
import { readFile, loadCPM, attachCPM, detachCPM } from './cpm.js';
import { Avatar } from './model.js';
import { FaceTracker, PoseFilter } from './tracking.js';
import { defaultSkin, skinFromFile, storeSkin, storedSkin, clearStoredSkin } from './skin.js';
import { activateTracking, identifySkin, rememberTracking } from './tracking-profiles.js';
import { flushPending, loadSettings, saveSettings, mergeImported, DEFAULTS } from './settings.js';
import { createCloud } from './cloud.js';
import { CloudLink } from './relay.js';
import { isDefaultRig, isLegacyRig, RIG_DEFAULTS } from './facerig.js';
import { gestureMenu } from './gestures.js';
import { buildGui } from './ui.js';
import { Mic, MouthGate, FaceMouthGate } from './audio.js';
import { FaceEditor } from './editor.js';
import { HairEditor } from './haireditor.js';
import { FaceStudio } from './studio.js';
import { autoPatches, defaultSkinPatches } from './faces.js';
import { drawOverlay, drawBody } from './overlay.js';
import { BodyTracking } from './body-tracking.js';
import { ArmFilter } from './arms.js';
import { PosePlayer, POSES, capturePose, hotkey, isGlobalKey } from './poses.js';
import { Background, loadBackgroundFile, saveBackgroundFile } from './background.js';
import { fetchState, fetchBackground, uploadBackground, deleteBackground, Link, packPose } from './sync.js';
import { skinFromDataURL } from './skin.js';
import { capeFromFile, capeFromHash, capeFromDataURL, storeCape, storedCape } from './cape.js';
import { CapePicker } from './capepicker.js';
import { EmoteLayer } from './emotes.js';
import { EmoteEditor } from './emoteeditor.js';
import { Recorder, download } from './recorder.js';
import { TimelinePanel } from './tlpanel.js';
import { PoseBuffer } from './timeline.js';
import { t } from './i18n.js';
import { ask } from './dialog.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
// /overlay = the OBS Browser Source: no UI, no webcam, just the model driven by the control page.
const OVERLAY = location.pathname.startsWith('/overlay') || params.has('overlay');
// /overlay?key=… is a signed-in user's overlay on the hosted site (the key is secret, per user).
const OVERLAY_KEY = OVERLAY && /^[0-9a-f]{32}$/.test(params.get('key') || '') ? params.get('key') : null;
// Running from the local server (npm start / start.bat), which also stores shared state.
const LOCAL_SERVER = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
// A browser that had an overlay key before this visit may already have OBS set up (see connectLink).
const HAD_OVERLAY_KEY = (() => { try { return !!localStorage.getItem('mcvt.overlayKey'); } catch { return false; } })();
// Hosted overlays: how long to stay in Realtime with no control page around, then how long to sleep between checks.
const OVERLAY_IDLE = 5 * 60e3, OVERLAY_CHECK = 15e3, OVERLAY_SLEEP = 60e3;
const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Resolves once the browser has drawn the page (or soon, if the tab is hidden).
const nextPaint = () => Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), sleep(150)]);
// Phones and tablets: touch-first and less GPU to spare.
const IS_PHONE = !!(navigator.userAgentData?.mobile ?? /Android|iPhone|iPod|Mobile/i.test(navigator.userAgent))
  || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820);
const IS_ELECTRON = /Electron\//.test(navigator.userAgent);

function readOverlayCache() {
  try { return JSON.parse(localStorage.getItem(`mcvt.overlay.${OVERLAY_KEY}`)); } catch { return null; }
}

class App {
  async init() {
    this.overlay = OVERLAY;
    if (OVERLAY) document.body.classList.add('overlay-mode');
    // Supabase Realtime (config.js), only to connect this page to the OBS overlay on the hosted site.
    this.cloud = await createCloud();
    // The local server holds the shared state so the OBS overlay sees the same setup.
    this.serverSync = LOCAL_SERVER && !OVERLAY_KEY;
    // After an import/reset the local copy is newer, so it wins once.
    const preferLocal = sessionStorage.getItem('mcvt.preferLocal') === '1';
    sessionStorage.removeItem('mcvt.preferLocal');
    const server = preferLocal || !this.serverSync ? null : await fetchState();
    // A keyed overlay shows the last avatar it was sent until the control page connects.
    const remote = server || (OVERLAY_KEY ? readOverlayCache() : null);
    const firstVisit = !OVERLAY && !remote && localStorage.getItem('mcvt.settings.v1') === null;
    this.settings = remote?.settings ? mergeImported(remote.settings) : (OVERLAY ? DEFAULTS() : loadSettings());
    if (server?.settings && !OVERLAY) saveSettings(this.settings);
    if (firstVisit && IS_PHONE) {
      // Phones: start light. Everything can be turned back up under Performance and Arm tracking.
      const s = this.settings;
      s.arms.quality = 'lite';
      Object.assign(s.perf, { bodyEvery: 3, renderScale: 0.75, shadowSize: 1024 });
      s.lighting.shadows = false;
      s.tracking.previewSize = 'small';
      saveSettings(s);
      this.phoneDefaults = true;
    }

    this.stage = new Stage($('stage'));
    this.avatar = new Avatar();
    this.stage.scene.add(this.avatar.root);
    this.stage.scene.add(this.avatar.nametag.group);
    this.emotes = new EmoteLayer();
    this.stage.scene.add(this.emotes.group);
    this.tracker = new FaceTracker($('video'));
    this.tracker.onEnded = () => this.reconnectCamera();
    this.filter = new PoseFilter();
    this.armFilter = new ArmFilter();
    this.bodyTracking = new BodyTracking();
    this.poses = new PosePlayer(() => this.allPoses());
    this.mic = new Mic();
    this.gate = new MouthGate();
    this.faceGate = new FaceMouthGate();
    this.overlays = 0;

    // Background: server copy first; otherwise the browser's own copy (and share it).
    this.bg = new Background($('bg'));
    // Backgrounds stay in this browser (and the local server).
    const serverBg = preferLocal || !this.serverSync ? null : await fetchBackground();
    if (serverBg) await this.bg.setFile(serverBg, !OVERLAY).catch(() => {});
    else if (!OVERLAY) {
      const local = await loadBackgroundFile();
      if (local) {
        await this.bg.setFile(local, false).catch(() => {});
        if (this.serverSync) uploadBackground(local).catch(() => {});
      }
    }
    // Skin: same idea.
    if (remote?.skin && DATA_IMAGE.test(remote.skin)) {
      try { this.skin = await skinFromDataURL(remote.skin); if (!OVERLAY) storeSkin(remote.skin); } catch { this.skin = null; }
    }
    this.skin ||= (OVERLAY ? null : await storedSkin()) || await defaultSkin();
    if (!OVERLAY) await identifySkin(this.skin);
    this.defaultSkinURL = (await defaultSkin()).dataURL;
    // Only replace the exact former starter, not custom PNGs, CPM avatars or edited faces.
    const oldStarter = this.skin.trackingId === 'png:3be130e67dbc5901873a461851c29505ea784c17271d5cbfd166efceeccd6169';
    const savedCPM = preferLocal && this.serverSync ? (await fetchState())?.cpm : server?.cpm;
    if (!OVERLAY && oldStarter && !savedCPM && this.settings.face.autoGenerated &&
        (isLegacyRig(this.settings.face.rig) || isDefaultRig(this.settings.face.rig))) {
      this.skin = await identifySkin(await defaultSkin());
      if (JSON.stringify(this.settings.scene.camera) === JSON.stringify({ pos: [1.73, 21.87, 32.65], target: [2.3, 26.59, -3.85] }))
        this.settings.scene.camera = DEFAULTS().scene.camera;
      this.settings.face.patches = null;
      storeSkin(this.skin.dataURL);
    }
    if (this.isDefaultSkin(this.skin)) this.fitFoxRig();
    // Cape: same idea (null = no cape).
    if (remote && 'cape' in remote) {
      this.cape = remote.cape && DATA_IMAGE.test(remote.cape) ? await capeFromDataURL(remote.cape) : null;
      if (!OVERLAY) storeCape(this.cape?.dataURL ?? null);
    } else this.cape = OVERLAY ? null : await storedCape();
    if (!this.settings.face.patches) this.regenerateFaces(true);
    if (!OVERLAY) this.fitDefaultFace();   // the overlay can't tell the default skin: it shows what it's sent
    if (firstVisit) this.newInstallDefaults();
    if (!OVERLAY) { this.editor = new FaceEditor(this); this.hairEditor = new HairEditor(this); this.studio = new FaceStudio(this); this.capePicker = new CapePicker(this); this.emoteEditor = new EmoteEditor(this); }
    try { this.cpm = await loadCPM(savedCPM, this.settings); }
    catch (err) { console.warn(err); if (!OVERLAY) this.toast(err.message, true); }
    this.rebuildModel();
    this.built = true;
    this.applyLighting();
    this.applyScene();
    this.stage.setCamera(this.settings.scene.camera || CAMERA_PRESETS.upper);

    this.connectLink();
    this.last = this.lastRender = this.lastPoseSent = performance.now();
    this.renderCount = 0; this.renderFps = 0; this.fpsT = this.last;
    this.applyPerf();
    this.stage.renderer.setAnimationLoop(() => this.frame());
    if (OVERLAY) {   // the overlay only draws what the control page sends
      // OBS keeps browser sources running, overnight too. With no control page around, leave
      // Realtime (it caps open connections) and look in again every minute.
      setInterval(() => {
        if (!(this.link instanceof CloudLink) || !this.controlAway) return;
        if (performance.now() - this.controlAway < (this.dozing ? OVERLAY_CHECK : OVERLAY_IDLE)) return;
        this.dozing = true;
        this.link.close();
        this.link = null;
        this._linkT = setTimeout(() => this.connectLink(), OVERLAY_SLEEP);
      }, 5000);
      return;
    }

    import('/config.js').then((c) => { if (c.default?.version) $('version').textContent = `v${c.default.version}`; }).catch(() => {});
    this.stage.controls.addEventListener('start', () => {   // dragging the camera takes it back from follow mode
      if (this.settings.scene.follow) { this.settings.scene.follow = false; this.followCtrl?.updateDisplay(); }
    });
    this.stage.controls.addEventListener('end', () => { this.settings.scene.camera = this.stage.getCamera(); this.save(); });
    this.stage.controls.addEventListener('change', () => {
      if (this.settings.scene.follow) return;   // overlays follow the head themselves
      const now = performance.now();
      if (this.overlays && now - (this._camSent || 0) > 40) { this._camSent = now; this.link?.send({ type: 'camera', camera: this.stage.getCamera() }); }
    });
    // An immediate reload must not discard the last slider change.
    window.addEventListener('pagehide',()=>{
      if(flushPending(this.settings))sessionStorage.setItem('mcvt.preferLocal','1');
    });
    this.rec = new Recorder(this);
    this.globalKeys = this.serverSync && await import('/config.js').then(m=>!!m.default.globalKeys).catch(()=>false);
    this.gui = buildGui(this);
    this.gestureMenu=gestureMenu(this);
    if(this.globalKeys)this.pushState(true);
    this.timeline = new TimelinePanel(this);
    this.rec.load();
    this.setupInput();
    this.setupBackgroundTicks();
    this.status(t('Ready. Press Start webcam at the top.'), 'warn');
    if (this.phoneDefaults) this.toast(t('Phone detected: using lighter settings (Lite arm tracking). Change them under Performance'));
    if (preferLocal) this.pushState();

    // Load the tracking model in the background so the page appears immediately.
    // Turn the webcam/mic back on if they were on last time.
    if (this.settings.tracking.autoStart || new URLSearchParams(location.search).has('autostart')) this.startCamera();
    if (this.settings.audio.autoStart) this.startMic();
  }

  // ---------------------------------------------------------------- OBS link
  /**
   * The live link to OBS: the user's own Realtime channel + direct WebRTC when signed in
   * (relay.js), the local server's WebSocket when running locally (sync.js), or none.
   */
  connectLink() {
    clearTimeout(this._linkT);
    this.link?.close();
    this.link = null;
    this.overlays = 0;
    // Hosted: the control page only joins Realtime once this browser has used OBS (it caps open connections).
    const key = this.overlay ? OVERLAY_KEY : (this.hostedObs && (this.obsUsed || HAD_OVERLAY_KEY) ? this.overlayKey : null);
    const role = this.overlay ? 'overlay' : 'control';
    if (key && this.cloud) {
      this.link = new CloudLink(this.cloud.client, key, role, (m) => this.onLink(m));
      if (this.overlay) this.controlAway = performance.now();
      // shortcut: browsers from before the obsUsed flag look for an OBS overlay for 90 s (longer than a sleeping overlay's minute); drop this once they've had time to visit.
      else if (!this.obsUsed) this._linkT = setTimeout(() => { if (!this.obsUsed) { this.link?.close(); this.link = null; this.obsStatus?.(); } }, 90e3);
    } else if (this.serverSync) this.link = new Link(role, (m) => this.onLink(m));
    else if (this.overlay) console.warn(OVERLAY_KEY ? 'The OBS link is not set up on this site' : 'This overlay link has no key: copy it again from the control page');
    if (!this.overlay) { this.obsStatus?.(); this.pushState(true); }
  }

  onLink(m) {
    const local = this.link instanceof Link;
    if (!this.overlay) {
      if (m.type === 'open') this.pushState(true);              // (re)connected: make sure the other side is current
      if (m.type === 'overlays') {
        if (m.count > this.overlays) this.pushState(true);
        if (m.count) this.obsUsed = true;
        this.overlays = m.count;
      }
      if (m.type === 'closed' && local) this.overlays = 0;      // (a direct WebRTC link survives a channel hiccup)
      if(m.type==='registeredHotkeys'){
        this.registeredKeys=new Set(m.keys);
        this.gestureMenu?.registered(m.gestures||[]);
      }
      if(m.type==='toggleGesture'&&local)this.gestureMenu?.trigger(m);
      if(m.type==='closed')this.gestureMenu?.registered([]);
      if(m.type==='closed')this.registeredKeys=null;
      if (m.type === 'togglePose') this.togglePose(m.id);       // a global key (desktop app), e.g. from a Stream Deck
      if (m.type === 'playEmote') this.playEmote(m.id);
      if (m.type === 'useCamera') this.useCamera(m.id);
      if (m.type === 'toggleRecord') this.rec.toggleRecord();
      if (m.type === 'hotkeysFailed') this.toast(t("Couldn't use {keys}: another app has it, or it isn't a valid key", { keys: m.keys.join(', ') }), true);
      this.obsStatus?.();
      return;
    }
    switch (m.type) {
      case 'open':
        // Catch up on anything that changed while disconnected.
        if (local) this.queue(async () => { const st = await fetchState(); if (st) await this.applyRemoteState(st); await this.refreshRemoteBackground(); });
        break;
      case 'state': this.queue(async () => { await this.applyRemoteState(m.state); this.cacheOverlayState(m.state); }); break;
      case 'background': if (local) this.queue(() => this.refreshRemoteBackground()); break;
      case 'camera': if (m.camera) this.stage.setCamera(m.camera); break;
      case 'pose':
        this.remotePose = m;
        // Direct poses carry the time they were made (t): play them at that pace. Relayed ones are eased below.
        if (m.relayed || !Number.isFinite(m.t)) this.poseBuf = null;
        else (this.poseBuf ||= new PoseBuffer()).push(m, performance.now() / 1000);
        break;
      case 'emote': this.playEmote(m.id); break;
      case 'controls':
        this.controlAway = m.count ? 0 : this.controlAway || performance.now();
        if (m.count) this.dozing = false;
        break;
    }
  }

  /** A keyed overlay remembers the last avatar, so OBS shows it straight away next time. */
  cacheOverlayState(state) {
    if (!OVERLAY_KEY) return;
    clearTimeout(this._cacheT);
    this._cacheT = setTimeout(() => {
      try { localStorage.setItem(`mcvt.overlay.${OVERLAY_KEY}`, JSON.stringify(state)); } catch { /* full: fine */ }
    }, 1000);
  }
  queue(fn) { this._q = (this._q || Promise.resolve()).then(fn).catch((e) => console.warn(e)); }

  async applyRemoteState(state) {
    if (!state?.settings) return;
    const next = mergeImported(state.settings);
    let skinChanged = false, capeChanged = false;
    if (state.skin && DATA_IMAGE.test(state.skin) && state.skin !== this.skin?.dataURL) {
      this.skin = await skinFromDataURL(state.skin);
      skinChanged = true;
    }
    if ('cape' in state && (state.cape || null) !== (this.cape?.dataURL ?? null)) {
      this.cape = state.cape && DATA_IMAGE.test(state.cape) ? await capeFromDataURL(state.cape) : null;
      capeChanged = true;
    }
    const key = (s) => {
      const { cpmFace, cpmFaceY, cpmFaceZ, cpmFaceScale, ...geometry } = s.model;
      return JSON.stringify([geometry, s.face, s.skin.arms]);
    };
    const changedCPM = (state.cpm?.data ?? null) !== (this.cpm?.source.data ?? null) ||
      (state.cpm?.name ?? null) !== (this.cpm?.name ?? null);
    if (changedCPM) this.replaceCPM(await loadCPM(state.cpm, next));
    const rebuild = changedCPM || skinChanged || key(next) !== key(this.settings);
    const camChanged = JSON.stringify(next.scene.camera) !== JSON.stringify(this.settings.scene.camera);
    this.settings = next;
    if (rebuild) this.rebuildModel(); else { this.avatar.settings = next; if (capeChanged) this.avatar.setCape(this.cape); }
    this.applyLighting(); this.applyScene(); this.applyPerf();
    if (camChanged && next.scene.camera) this.stage.setCamera(next.scene.camera);
  }

  async refreshRemoteBackground() {
    const blob = await fetchBackground();
    if (blob) await this.bg.setFile(blob, false); else await this.bg.clearFile();
    this.applyScene();
  }

  /** Send settings + skin to OBS overlays (and the local server, which saves them). */
  pushState(now = false) {
    if (this.overlay || !this.link) return;
    clearTimeout(this._pushT);
    const go = () => this.link?.send({ type: 'state', state: { cpmHotkeys: this.globalKeys ? this.gestureMenu?.bindings() : undefined, cpm: this.serverSync ? this.cpm?.source ?? null : null, settings: this.settings, skin: this.skin.dataURL, cape: this.cape?.dataURL ?? null } });
    if (now) go(); else this._pushT = setTimeout(go, 250);
  }

  /** Hosted site: OBS connects through Supabase Realtime, using this browser's own secret key. */
  get hostedObs() { return !!this.cloud && !this.serverSync; }
  /** This browser has copied an overlay URL or had an overlay connect: keep the hosted link open. */
  get obsUsed() { try { return localStorage.getItem('mcvt.obsUsed') === '1'; } catch { return false; } }
  set obsUsed(v) { try { localStorage.setItem('mcvt.obsUsed', v ? '1' : '0'); } catch { /* storage blocked */ } }
  /** This browser's secret OBS overlay key: made once and kept in this browser. */
  get overlayKey() {
    let k = null;
    try { k = localStorage.getItem('mcvt.overlayKey'); } catch { /* storage blocked */ }
    if (!/^[0-9a-f]{32}$/.test(k || '')) {
      k = crypto.randomUUID().replaceAll('-', '');
      try { localStorage.setItem('mcvt.overlayKey', k); } catch { /* storage blocked */ }
    }
    return k;
  }
  /** The OBS overlay URL, and copying it. Hosted site: a secret link for this browser. */
  get overlayUrl() {
    // Hosted: no key until the URL is first copied, so later visits don't look for an overlay that can't exist.
    if (this.hostedObs) return this.obsUsed || HAD_OVERLAY_KEY ? `${location.origin}/overlay?key=${this.overlayKey}` : '';
    return this.serverSync ? `${location.origin}/overlay` : '';
  }
  /** A new secret link (if the old one leaked). The old link stops working. */
  async newOverlayLink() {
    if (!(await ask(t("Make a new OBS overlay link? The old link stops working, so you'll need to paste the new one into OBS."), { ok: t('Make new link'), danger: true }))) return;
    try { localStorage.removeItem('mcvt.overlayKey'); } catch { /* storage blocked */ }
    this.connectLink();
    this.obsStatus?.();
    this.copyOverlayUrl();
  }
  async copyOverlayUrl() {
    if (this.hostedObs && !this.obsUsed) {
      this.obsUsed = true;
      if (!this.link) this.connectLink();
    }
    const url = this.overlayUrl;
    if (!url) return this.toast(t("The OBS overlay isn't available on this site. Run the app with the local server (npm start)"), true);
    try { await navigator.clipboard.writeText(url); this.toast(t('Copied. In OBS add a Browser source and paste it. Keep this link private')); }
    catch { prompt(t('Copy this URL into an OBS Browser source:'), url); }
  }

  /**
   * Tracking and sending poses to OBS run on a worker timer, not only on animation frames: those slow down and come
   * unevenly when a game has the screen (and nearly stop when the window is minimised), which made the model stutter
   * in OBS. Each animation frame also works out the pose for itself before drawing this window (see frame).
   */
  setupBackgroundTicks() {
    // Asks for 120 ticks a second; Windows timers give ~65. Either way faster than any camera (60 fps at most), so
    // tracking doesn't wait an extra tick for a webcam frame. FaceTracker.poll skips ticks with no new frame.
    const src = 'setInterval(()=>postMessage(0),1000/120);';
    this.ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    this.ticker.onmessage = () => this.track();
  }

  /** Every timer tick and drawn frame: track the new webcam frame (if any), work out the pose and send it to OBS. */
  track() {
    const fresh = this.tracker.running && this.tracker.poll();
    const now = performance.now();   // after tracking (~5-10 ms): the pose is for when it's drawn and sent
    if (fresh) this.previewDue = true;
    // First start: keep "please wait" up until a webcam frame has actually been tracked.
    if (this.busyWait && (this.tracker.seq > this.busyWait.seq || now > this.busyWait.until || !this.tracker.running)) {
      this.camWarm = this.tracker.seq > this.busyWait.seq;
      this.busyWait = null;
      this.hideBusy();
    }
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    let pose = this.filter.update(this.tracker.running ? this.tracker.raw : null, this.settings, dt, now, this.tracker.seq);
    pose.arms = this.armFilter.update(this.tracker.running ? this.tracker.poseImage : null, this.tracker.poseWorld, this.settings, dt, this.tracker.video.videoWidth / this.tracker.video.videoHeight || 4/3,this.tracker.hands);
    if (this.tracker.running) {
      const seen = !!this.tracker.raw;
      const arms = ['left','right'].filter(k=>pose.arms[k].seen).map(k=>t(k==='left'?'L':'R')+(pose.arms[k].mode==='palm'?' (mão próxima)':'')).join(' ') || t('out of view');
      const armsTxt = this.settings.arms.enabled ? ` · ${t('arms: {arms}', { arms })}` : '';
      const msg = seen ? `${t('Tracking · {n} fps', { n: this.tracker.fps.toFixed(0) })}${armsTxt}`
        : pose.lost ? t('Face lost: holding the last pose until it comes back') : t('No face found. Check lighting and look at the camera.');
      this.status(msg, seen ? 'ok' : 'warn', true);
    }
    this.updateMouth(pose, now, dt);
    pose.expr.jaw = this.tracker.running && this.tracker.raw && this.settings.audio.source !== 'mic' &&
      this.settings.audio.source !== 'both' ? Math.max(0,(this.faceGate.jaw-.07)/.60) : 0;
    pose = this.bodyTracking.apply(pose,this.settings,this.tracker.running?this.tracker.poseImage:null,
      this.tracker.poseWorld,dt,this.tracker.video.videoWidth/this.tracker.video.videoHeight);
    pose = this.autoBlink(pose, now);
    this.tracked = pose;   // before preset poses: what the + button saves
    pose = this.poses.apply(pose, this.settings, dt, now / 1000);
    if (this.settings.audio.mouthOff) pose = { ...pose, mouthLevel: 0, talk: 0 };   // poses can open it too
    const forced = this.editor.previewState();
    if (forced) pose = { ...pose, blinkR: forced.eyeR, blinkL: forced.eyeL, mouthLevel: forced.mouth, talk: 0 };
    pose = this.studio.apply(pose);   // the Face designer's test sliders, while it's open
    this.gestureMenu?.tick(pose,now);
    if (this.rec) { pose = this.rec.pose(pose); this.rec.capture(pose, now); }   // a recording playing takes over, OBS included
    // Stream the pose to OBS overlays: every tracked webcam frame, and in between about 60 times a second (12 ms, not
    // 15: Windows ticks ~15.6 ms apart, and a gap just under the limit would skip every other one).
    if (this.overlays && (fresh || now - this.lastPoseSent > 12)) { this.lastPoseSent = now; this.link?.send({ ...packPose(pose), t: now / 1000 }); }
    this.pose = pose;
  }

  /** Animation frame: draw this window with the latest pose (OBS overlay: animate from what the control page sent). */
  frame() {
    const now = performance.now();
    if (this.overlay) return this.overlayFrame(now);
    if (this.overCap(now)) return;
    // The pose for this very moment: drawing the last tick's made motion uneven on screen (the hair most) when tracking
    // a 60 fps camera kept the ticks irregular.
    this.track();
    const pose = this.pose;
    if (this.previewDue && this.tracker.running) this.drawPreview(this.tracked);
    this.previewDue = false;
    if (this.meterLevel == null) $('mic').style.display = 'none';
    else this.drawMouthMeter(this.meterLevel, this.mic.running, this.tracker.running);
    this.avatar.update(pose, this.settings);
    this.followCamera(pose);
    this.avatar.updateNametag(this.stage.camera, this.settings);
    this.emotes.update(this.avatar.groups.head, this.avatar.root.scale.x, this.stage.camera, now);
    this.stage.render();
    this.studio.draw();
    this.countFps(now);
  }

  /** True when drawing now would exceed Max render FPS (the overlay gets it from the control page's settings). */
  overCap(now) {
    const cap = this.settings.perf.fpsCap;
    if (!cap) return false;
    const interval = 1000 / cap, elapsed = now - this.lastRender;
    if (elapsed < interval - 0.5) return true;
    // Step by exactly one interval so the average hits the cap on any refresh rate
    // (now - elapsed % interval overshot: a frame just under one interval didn't advance the clock).
    this.lastRender = elapsed > interval * 2 ? now : this.lastRender + interval;
    return false;
  }

  /** OBS overlay: animate the model from the latest pose the control page sent. */
  overlayFrame(now) {
    if (this.overCap(now)) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const r = this.poseBuf?.at(now / 1000) || this.remotePose;
    const p = (this._rp ||= {
      headYaw: 0, headPitch: 0, headRoll: 0, lean: 0, blinkL: false, blinkR: false, mouthLevel: 0, talk: 0, t: 0, expr: {},
      legs: {left:{q:new THREE.Quaternion(),qe:new THREE.Quaternion(),w:0},right:{q:new THREE.Quaternion(),qe:new THREE.Quaternion(),w:0}},
      arms: { left: { q: new THREE.Quaternion(), qe: new THREE.Quaternion(), w: 0, seen: false }, right: { q: new THREE.Quaternion(), qe: new THREE.Quaternion(), w: 0, seen: false } },
    });
    p.t += dt;
    if (r) {
      // Relayed poses arrive a few times a second: ease towards them instead of jumping.
      const k = r.relayed ? 1 - Math.exp(-dt / 0.09) : 1;
      for(const key of ['torsoYaw','torsoRoll'])p[key]=Number.isFinite(r[key])?(p[key]??0)*(1-k)+r[key]*k:undefined;
      p.gestures=r.gestures; p.gestureModel=r.gestureModel;
      p.cpmTime=Number.isFinite(r.cpmTime)?r.cpmTime:undefined;
      for (const key of ['headYaw', 'headPitch', 'headRoll', 'lean', 'talk']) p[key] += ((r[key] || 0) - p[key]) * k;
      for (const key of ['blinkL', 'blinkR', 'mouthLevel']) p[key] = r[key];
      for (const key in r.expr) p.expr[key] = (p.expr[key] || 0) + (r.expr[key] - (p.expr[key] || 0)) * k;
      for (const group of ['arms','legs']) for (const side of ['left', 'right']) {
        const src = r[group]?.[side], dst = p[group][side];
        if (!src) { dst.w = 0; continue; }
        const q = (this._tq ||= new THREE.Quaternion());
        dst.q.slerp(q.fromArray(src.q), k); dst.qe.slerp(q.fromArray(src.qe), k);
        dst.w += (src.w - dst.w) * k; dst.seen = src.seen;
      }
    }
    this.avatar.update(p, this.settings);
    this.followCamera(p);
    this.avatar.updateNametag(this.stage.camera, this.settings);
    this.emotes.update(this.avatar.groups.head, this.avatar.root.scale.x, this.stage.camera, now);
    this.stage.render();
  }

  countFps(now) {
    this.renderCount++;
    if (now - this.fpsT < 500) return;
    this.renderFps = (this.renderCount * 1000) / (now - this.fpsT);
    this.renderCount = 0; this.fpsT = now;
    const el = $('fps');
    if (!this.settings.perf.showFps) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    const tk = this.tracker, cam = tk.cameraInfo;
    const parts = [t('Render {n} fps', { n: `<b>${this.renderFps.toFixed(0)}</b>` })];
    if (tk.running) {
      parts.push(t('Tracking {n} fps', { n: `<b>${tk.fps.toFixed(0)}</b>` }));
      if (cam) parts.push(t('Webcam {size} @ {fps}', { size: `${cam.width}×${cam.height}`, fps: Math.round(cam.fps) }));
      parts.push(t('Face {n} ms', { n: tk.faceMs.toFixed(1) }) + (tk.pose ? ` · ${t('Body {n} ms', { n: tk.poseMs.toFixed(1) })}` : ''));
    }
    el.innerHTML = parts.join('<span class="sep">|</span>');
  }

  /** Apply the Performance settings that don't need a restart. */
  applyPerf() {
    const p = this.settings.perf;
    this.stage.setRenderScale(p.renderScale);
    this.tracker.bodyEvery = Math.max(1, p.bodyEvery | 0);
    if (!p.showFps) $('fps').style.display = 'none';
  }

  /** One click: the cheap options for slower PCs. */
  fastPreset() {
    const s = this.settings;
    Object.assign(s.perf, { bodyEvery: 3, renderScale: 0.75, shadowSize: 1024, showFps: true });
    s.arms.quality = 'lite';
    s.lighting.shadows = false;
    s.tracking.overlay = s.tracking.overlay === 'mesh' ? 'contours' : s.tracking.overlay;
    this.applyPerf(); this.applyLighting(); this.applyArms(); this.save();
    for (const c of this.gui.controllersRecursive()) c.updateDisplay();
    this.toast(t('Fast preset applied: Lite body tracker, body every 3rd frame, 75% resolution, no shadows'));
  }

  // ---------------------------------------------------------------- model / scene
  replaceCPM(next) {
    this.cpm?.image?.close();
    this.cpm = next;
    if(next&&!this.overlay){
      this.editor?.toggle(false);this.studio?.toggle(false);this.capePicker?.toggle(false);
    }
  }

  async openCPM(file) {
    const token = this.cpmToken = {};
    try {
      const next = await loadCPM(await readFile(file), this.settings);
      if (token !== this.cpmToken) { next.image?.close(); return; }
      const frame = !this.cpm && JSON.stringify(this.settings.scene.camera) === JSON.stringify(DEFAULTS().scene.camera);
      this.replaceCPM(next);
      this.rebuildModel();
      if (frame) this.setView('cpm'); else this.save();
      this.pushState(true);
      this.toast('CPM: ' + file.name + (next.image ? ' · '+next.motion.mode : ' · usando o PNG atual como textura'));
    } catch (err) { if(token===this.cpmToken)this.toast('CPM: '+err.message,true); }
  }

  leaveCPM() {
    this.cpmToken = null;
    this.replaceCPM(null);
    this.rebuildModel();
    this.save(); this.pushState(true);
  }

  switchTracking(){
    if(this.overlay)return;
    const id=(this.cpm||this.skin).trackingId;
    if(!id)return;
    if(id===this.trackingProfile?.id){
      if(!this.cpm&&this.skin.label){
        this.trackingProfile.label=this.skin.label;
        this.settings.trackingProfiles.entries[id].label=this.skin.label;
      }
      return;
    }
    const s=this.settings,previous=this.trackingProfile;
    if(previous)rememberTracking(s,previous.id);
    const {elbows,elbowRow}=s.model;
    this.trackingProfile=activateTracking(s,this.cpm,this.skin);
    // CPM skinning batches may have been prepared with the outgoing elbow pivot.
    if(this.cpm&&(elbows!==s.model.elbows||elbowRow!==s.model.elbowRow))this.cpm.built=null;
    if(!previous)return;
    const time=this.filter.pose.t;
    this.filter=new PoseFilter();this.filter.pose.t=time;
    this.armFilter.reset();this.bodyTracking=new BodyTracking();
    this.gate=new MouthGate();this.faceGate=new FaceMouthGate();this._blinkAt=0;
    this.tracker.bodyEvery=Math.max(1,s.perf.bodyEvery|0);
    this.applyArms();this.refreshGui();
  }

  rebuildModel() {
    if (this.isDefaultSkin(this.skin)) {
      this.skin.isDefault=true;
      this.skin.label ||= 'FoxVoxel Fox';
    }
    // Keep the starter's flat layer separate from imported PNG and CPM settings.
    const model = this.settings.model;
    const starter = !this.cpm && this.isDefaultSkin(this.skin);
    if (starter && model.otherOuterStyle == null) {
      model.otherOuterStyle = model.outerStyle;
      model.outerStyle = 'flat';
    } else if (!starter && model.otherOuterStyle != null) {
      model.outerStyle = model.otherOuterStyle;
      delete model.otherOuterStyle;
    }
    this.switchTracking();
    detachCPM(this.avatar);
    this.cpmLabel = this.cpm?.name || 'PNG';
    if (this.cpm) $('blink-tip')?.classList.remove('show');
    this.avatar.cape = this.cape;
    this.avatar.build(this.skin, this.settings);
    this.refreshGui();
    attachCPM(this.avatar, this.cpm, this.settings);
    this.refreshMotion?.();
    this.gestureMenu?.refresh();
    this.editor?.refresh();
    this.hairEditor?.refresh();
  }
  /** Re-guess the expression faces from the skin (unless the user has painted their own). */
  /** Is this the default skin (also when it was saved in the browser)? */
  isDefaultSkin(skin) { return !!skin && (skin.isDefault || (!!this.defaultSkinURL && skin.dataURL === this.defaultSkinURL)); }
  fitFoxRig() {
    const rig=this.settings.face.rig;
    if (isLegacyRig(rig)) Object.assign(rig,RIG_DEFAULTS(),{useEyes:rig.useEyes,useMouth:rig.useMouth});
  }
  /** New installs (and Reset everything) start with these on; settings saved by older versions keep them off. */
  newInstallDefaults() {
    const rig = this.settings.face.rig;
    rig.useEyes = rig.useMouth = this.isDefaultSkin(this.skin);   // the default design is made for the default skin
    this.settings.model.hair = !this.isDefaultSkin(this.skin);
  }
  /** The default skin's Default face (its eyes and mouth painted out) belongs to that skin, unless it was edited. */
  fitDefaultFace() {
    const P = this.settings.face.patches, def = defaultSkinPatches().designed;
    if (this.isDefaultSkin(this.skin)) P.designed ||= def;
    else if (JSON.stringify(P.designed) === JSON.stringify(def)) delete P.designed;
  }
  regenerateFaces(force = false) {
    const f = this.settings.face;
    if (!force && !f.autoGenerated) return false;
    // The default skin has hand-painted faces; any other skin gets faces guessed from it.
    f.patches = this.isDefaultSkin(this.skin) ? defaultSkinPatches() : autoPatches(this.skin, this.settings.model.showOuter);
    f.autoGenerated = true;
    this.avatar.invalidateFaces();   // head is rebuilt on the next frame
    this.save();
    return true;
  }
  applyLighting() { this.stage.applyLighting(this.settings); }
  applyScene() {
    // In OBS the background is usually transparent so the model sits on top of your scene.
    const s = this.settings;
    // ?green: the output window, captured as a window, where green + Chroma Key is reliable and transparency isn't.
    const eff = this.overlay && s.obs.transparent ? { ...s, scene: { ...s.scene, background: params.has('green') ? 'green' : 'transparent' } } : s;
    this.stage.applyScene(eff);
    this.bg?.apply(eff.scene);
    if (this.overlay) { this.stage.controls.enabled = false; return; }
    const tr = this.settings.tracking, pv = $('preview');
    pv.style.display = this.tracker?.running && tr.showPreview ? 'block' : 'none';
    pv.classList.toggle('mirror', tr.mirror);
    pv.classList.toggle('keep', tr.previewOnStream);
    pv.style.width = { small: '220px', medium: '320px', large: '440px' }[tr.previewSize] || '320px';
    if (this.tracker && !tr.showPreview) $('overlay').getContext('2d').clearRect(0, 0, 1e4, 1e4);
  }
  // ---------------------------------------------------------------- camera presets
  /** Built-in views, then your own saved cameras. */
  allCameras() {
    return [{ id: 'head', label: t('Head'), title: t('View: head close-up') }, { id: 'upper', label: t('Upper body'), title: t('View: upper body') },
      { id: 'full', label: t('Full body'), title: t('View: full body') }, ...(this.cpm?[{id:'cpm',label:'Modelo CPM'}]:[]), ...this.settings.cameras.custom];
  }
  /** A camera preset's button or hotkey: a built-in view, or a saved camera with its field of view and face follow. */
  useCamera(id) {
    if (CAMERA_PRESETS[id]) return this.setView(id);
    const c = this.settings.cameras.custom.find((x) => x.id === id), sc = this.settings.scene;
    if (!c) return;
    Object.assign(sc, { fov: c.fov, follow: !!c.follow, followView: c.follow ? c.followView : sc.followView });
    this.stage.setCamera(c);
    this.applyScene();
    sc.camera = this.stage.getCamera();
    this.save(); this.refreshGui();
  }
  /** The + button: save the camera as it is now (place, field of view and whether it follows your face). */
  addCamera() {
    const sc = this.settings.scene, list = this.settings.cameras.custom;
    const c = { id: `cam-${Date.now().toString(36)}`, label: t('My camera {n}', { n: list.length + 1 }), ...this.stage.getCamera(),
      fov: sc.fov, follow: !!sc.follow && !!sc.followView, followView: sc.follow ? sc.followView : null };
    list.push(c);
    this.settings.cameras.keys[c.id] = '';
    this.camerasChanged();
    this.toast(t('Saved "{name}". Rename it or give it a key under Camera presets', { name: c.label }));
  }
  deleteCamera(id) {
    const s = this.settings.cameras;
    s.custom = s.custom.filter((c) => c.id !== id);
    delete s.keys[id];
    this.camerasChanged();
  }
  camerasChanged() { this.save(); this.renderCameraSettings?.(); this.updateCameraButtons?.(); }

  setView(name) {
    this.stage.setCamera(CAMERA_PRESETS[name]);
    if (this.settings.scene.follow) this.anchorFollow({});   // presets are framed for a head facing forward
    this.settings.scene.camera = this.stage.getCamera();
    this.save();
  }
  /** The head pivot in the world, and the turn of the face (yaw and pitch, no roll or talking nod). */
  headFrame(pose) {
    const head = this.avatar.groups.head;
    head.updateWorldMatrix(true, false);
    return { pivot: head.getWorldPosition(new THREE.Vector3()), q: headTurn(pose) };
  }
  /** Camera follow: remember where the camera is relative to the head now, as if facing forward. */
  anchorFollow(pose = this.pose || {}) {
    const { pivot, q } = this.headFrame(pose);
    this.settings.scene.followView = anchorView(this.stage.camera.position, this.stage.controls.target, pivot, q);
  }
  /** Camera follow: keep the camera's place relative to the head, so it turns as you turn. */
  followCamera(pose) {
    const sc = this.settings.scene, v = sc.followView;
    if (!sc.follow || !v) return;
    const { pivot, q } = this.headFrame(pose);
    placeView(v, pivot, q, this.stage.camera.position, this.stage.controls.target);
  }
  save() {
    if (this.overlay) return;
    rememberTracking(this.settings,this.trackingProfile?.id);
    saveSettings(this.settings, () => this.toast(t("Couldn't save the settings in this browser: its storage is full. Remove some uploaded emotes"), true));
    this.pushState();
    $('preview').classList.toggle('mirror', this.settings.tracking.mirror);
  }

  // ---------------------------------------------------------------- skins
  setSkin(skin, label) {
    this.cpmToken = null; this.replaceCPM(null);
    this.skin = skin;
    skin.label=label;
    // The default design only fits the default skin: loading another one turns it off, unless the design was edited.
    const rig = this.settings.face.rig;
    if (!this.isDefaultSkin(skin) && (isDefaultRig(rig) || isLegacyRig(rig))) { rig.useEyes = rig.useMouth = false; this.rigCtrls?.forEach((c) => c.updateDisplay()); }
    if (this.isDefaultSkin(skin)) this.fitFoxRig();
    storeSkin(skin.dataURL);
    const regenerated = this.regenerateFaces();
    this.fitDefaultFace();
    this.rebuildModel();
    this.save(); this.pushState(true);
    this.toast(`${t('{name} loaded', { name: label })}${skin.slim ? ` ${t('(slim arms detected)')}` : ''}${regenerated ? '' : `. ${t('Your painted faces were kept')}`}`);
    this.blinkTip();
  }
  /** After a skin change, a corner tip: the blink face is guessed from the skin and may not fit it. */
  blinkTip() {
    $('blink-tip').classList.add('show');
    clearTimeout(this._tipT);
    this._tipT = setTimeout(() => $('blink-tip').classList.remove('show'), 10000);
  }
  pickSkinFile() { $('file-skin').click(); }

  // ---------------------------------------------------------------- capes
  /** cape: prepareCape() result or null. id: 'none' | 'custom' | official texture hash. */
  setCape(cape, id, name) {
    this.cape = cape;
    Object.assign(this.settings.cape, { id: cape ? id : 'none', name: cape ? name : '', show: cape ? true : this.settings.cape.show });
    storeCape(cape?.dataURL ?? null);
    this.avatar.setCape(cape);
    this.save(); this.refreshGui();
    this.capePicker?.refresh();
    this.toast(cape ? t('Cape: {name}', { name }) : t('Cape removed'));
  }
  removeCape() { this.setCape(null); }
  pickCapeFile() { $('file-cape').click(); }
  async loadCapeFile(file) {
    try { this.setCape(await capeFromFile(file), 'custom', file.name.replace(/\.png$/i, '')); } catch (e) { this.toast(e.message, true); }
  }
  async useOfficialCape(entry) {
    try { this.setCape(await capeFromHash(entry.hash), entry.hash, entry.name); }
    catch { this.toast(t("Couldn't download the {name} cape. Is this PC online?", { name: entry.name }), true); }
  }

  // ---------------------------------------------------------------- background image
  pickBackgroundFile() { $('file-bg').click(); }
  async setBackgroundFile(file) {
    try {
      await this.bg.setFile(file);
      if (this.serverSync) uploadBackground(file).catch((e) => this.toast(t("OBS won't get this background: {error}", { error: e.message }), true));
      this.settings.scene.background = 'image';
      this.applyScene(); this.save(); this.refreshGui();
      const name = file.name || t('image');
      this.toast(this.hostedObs
        ? t("Background set to {name}. It's kept in this browser only, not in OBS: add your background in OBS behind the overlay", { name })
        : t('Background set to {name}', { name }));
    } catch (e) { this.toast(t('Could not use that background: {error}', { error: e.message }), true); }
  }
  async removeBackground() {
    await this.bg.clearFile();
    if (this.serverSync) await deleteBackground();
    this.settings.scene.bgUrl = '';
    this.settings.scene.background = 'color';
    this.applyScene(); this.save(); this.refreshGui();
    this.toast(t('Background image removed'));
  }
  refreshGui() { this.updateParts?.(); for (const c of this.gui?.controllersRecursive() ?? []) c.updateDisplay(); }

  /** Dropped/picked image: a skin if it has skin dimensions, otherwise a background. */
  async loadImageFile(file) {
    if (/\.cpm(project|model)$/i.test(file.name)) return this.openCPM(file);
    if (file.name.endsWith('.json')) return this.applyImported(file);
    if (file.type.startsWith('video/')) return this.setBackgroundFile(file);
    const token=this.cpmToken={};
    try {
      const skin=await identifySkin(await skinFromFile(file));
      if(token===this.cpmToken)this.setSkin(skin,file.name);
    }
    catch (e) {
      if(token!==this.cpmToken)return;
      if (e.notSkin) {
        // Cape-only formats (46×22, 22×17) aren't skins; 64×32 capes need the cape button.
        if (file.type === 'image/png') try { return this.setCape(await capeFromFile(file), 'custom', file.name.replace(/\.png$/i, '')); } catch {}
        return this.setBackgroundFile(file);
      }
      this.toast(e.message, true);
    }
  }
  async loadSkinFile(file) {
    if (/\.cpm(project|model)$/i.test(file.name)) return this.openCPM(file);
    const token=this.cpmToken={};
    try {
      const skin=await identifySkin(await skinFromFile(file));
      if(token===this.cpmToken)this.setSkin(skin,file.name);
    } catch (e) { if(token===this.cpmToken)this.toast(e.message,true); }
  }
  async resetSkin() {
    const token=this.cpmToken={};
    const skin=await identifySkin(await defaultSkin());
    if(token!==this.cpmToken)return;
    this.replaceCPM(null);clearStoredSkin();this.skin=skin;
    const model = this.settings.model;
    model.otherOuterStyle ??= model.outerStyle;
    model.outerStyle = 'flat';
    model.showOuter = true;
    model.hair = false;
    this.fitFoxRig();
    const rig=this.settings.face.rig;
    if (isDefaultRig(rig)) {
      rig.useEyes=rig.useMouth=true;
      this.rigCtrls?.forEach(c=>c.updateDisplay());
    }
    this.regenerateFaces();this.fitDefaultFace();this.rebuildModel();
    this.save();this.pushState(true);this.toast('Using the default skin');this.blinkTip();
  }

  // ---------------------------------------------------------------- webcam
  async toggleCamera() { if (this.tracker.running) this.stopCamera(); else this.startCamera(); }
  async startCamera() {
    this.abortTrackerTest?.();
    if (this.camStarting) return false;
    this.camStarting = true;
    const first = !this.camWarm;
    this.setCamButton();
    try {
      this.status(t('Starting webcam…'), 'warn');
      if (first) {
        // The first start loads and warms up face tracking, which can freeze a phone for a few
        // seconds. Say so before it happens, and let the browser draw the message first.
        this.showBusy(t('Starting your webcam…'), t('Setting up face tracking. This takes a few seconds the first time, and the page may pause for a moment. Your camera stays on your device.'));
        await nextPaint();
      }
      await this.loadTracker();
      const p = this.settings.perf;
      const recovered = await this.tracker.start(this.settings.tracking.deviceId, { fps: p.cameraFps, res: p.cameraRes });
      if (recovered) {
        const track = this.tracker.stream.getVideoTracks()[0];
        this.settings.tracking.deviceId = track?.getSettings().deviceId || '';
        this.toast(t('Camera reconnected: {camera}', { camera: track?.label || t('Default camera') }));
      }
      const cam = this.tracker.cameraInfo;
      if (cam && p.cameraFps > 30 && cam.fps && cam.fps < p.cameraFps - 1) {
        this.toast(t("Your webcam is running at {n} fps. It doesn't offer {want} fps at this resolution", { n: Math.round(cam.fps), want: p.cameraFps }));
      }
      if (first) this.busyWait = { seq: this.tracker.seq, until: performance.now() + 20000 };
      this.settings.tracking.autoStart = true; this.save();
      this.applyScene();
      const cams = await FaceTracker.cameras().catch(() => []);
      const opts = { [t('Default camera')]: '' };
      cams.forEach((c, i) => { opts[c.label || t('Camera {n}', { n: i + 1 })] = c.deviceId; });
      this.camOptions = opts;
      this.deviceCtrl.options(opts);
      return true;
    } catch (e) {
      console.error(e);
      let msg;
      if (e?.name === 'NotAllowedError') {
        msg = IS_ELECTRON ? t('Camera access denied. Check camera privacy settings in Windows.') :
          t('Webcam permission was denied. Allow camera access in the address bar.');
      } else {
        const reason = {
          NotReadableError: t('Camera busy or unavailable. Close other apps using it and try again.'),
          NotFoundError: t('No camera found. Connect a webcam and try again.'),
          OverconstrainedError: t('Camera settings unavailable. Try a different camera or resolution.'),
        }[e?.name];
        msg = t('Webcam error: {error}', { error: reason || e?.message?.trim() || e?.name || t('Unable to start the camera.') });
      }
      this.status(msg, 'err');
      this.busyWait = null;
      this.hideBusy();
      return false;
    } finally {
      this.camStarting = false;
      this.setCamButton();
    }
  }
  setCamButton() {
    const b = $('btn-cam');
    if (!b) return;
    b.disabled = !!this.camStarting;
    b.textContent = this.camStarting ? t('Starting…') : this.tracker.running ? t('Stop webcam') : t('Start webcam');
    b.classList.toggle('on', this.tracker.running && !this.camStarting);
    document.body.classList.toggle('cam-on', this.tracker.running && !this.camStarting);   // shows the Calibrate button
  }
  showBusy(title, text) {
    $('busy-title').textContent = title;
    $('busy-text').textContent = text;
    $('busy').classList.add('show');
  }
  hideBusy() { $('busy').classList.remove('show'); }
  /** The camera was switched off from outside (Windows, another app): keep trying to get it back. */
  async reconnectCamera() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    this.tracker.stop();
    this.setCamButton();
    this.toast(t('The webcam was switched off by Windows or another app. Reconnecting…'), true);
    while (this.settings.tracking.autoStart && !this.tracker.running) {
      await new Promise((r) => setTimeout(r, 2000));
      if (!this.settings.tracking.autoStart || this.tracker.running) break;   // stopped or restarted by hand
      if (await this.startCamera()) { this.toast(t('Webcam reconnected')); break; }
    }
    this.reconnecting = false;
  }
  stopCamera() {
    this.abortTrackerTest?.();
    this.tracker.stop();
    this.filter.reset();
    this.bodyTracking.legFilter.reset();
    this.armFilter.reset();
    this.settings.tracking.autoStart = false; this.save();
    this.setCamButton();
    this.applyScene();
    this.status(t('Webcam stopped'), 'warn');
  }
  // ---------------------------------------------------------------- microphone
  toggleMic() { if (this.mic.running) this.stopMic(); else this.startMic(); }
  async startMic() {
    try {
      const a = this.settings.audio;
      await this.mic.start(a.deviceId, a.noiseSuppression);
      a.autoStart = true; this.save();
      this.micButton.name(t('Stop microphone'));
      this.applyScene();
      const mics = await Mic.devices();
      const opts = { [t('Default microphone')]: '' };
      mics.forEach((m, i) => { opts[m.label || t('Microphone {n}', { n: i + 1 })] = m.deviceId; });
      this.micOptions = opts;
      this.micDeviceCtrl.options(opts);
      if (this.mic.suspended) this.toast(t('Click anywhere on the page to switch the mic on'));
    } catch (e) {
      console.error(e);
      this.toast(e.name === 'NotAllowedError' ? t('Microphone permission was denied. Allow it in the address bar.') : t('Microphone error: {error}', { error: e.message }), true);
    }
  }
  stopMic() {
    this.mic.stop();
    this.settings.audio.autoStart = false; this.save();
    this.micButton.name(t('Start microphone'));
    this.applyScene();
  }
  /** Mouth level from the mic, the face tracker, or a combination of the two. */
  /** Auto-blink: a quick blink every 2–6 s, on top of tracked blinks. Returns a copy (pose is the filter's state). */
  autoBlink(pose, now) {
    if (!this.settings.tracking.autoBlink || pose.blinkL !== pose.blinkR) return pose;
    const next = () => now + 2000 + Math.random() * 4000;
    this._blinkAt ||= next();
    if (now < this._blinkAt) return pose;
    if (now > this._blinkAt + 150) { this._blinkAt = next(); return pose; }
    return { ...pose, blinkL: true, blinkR: true };
  }

  updateMouth(pose, now, dt) {
    const a = this.settings.audio;
    if (a.mouthOff) { pose.mouthLevel = pose.talk = 0; this.meterLevel = null; return; }
    const micOn = this.mic.running && !this.mic.suspended;
    const faceOn = this.tracker.running && !!this.tracker.raw;   // a face is actually visible
    const mic = micOn ? this.gate.update(this.mic.levelDb(), a, now, dt) : 0;
    const face = faceOn ? this.faceGate.update(this.tracker.raw.jaw, a, now, dt) : 0;
    const micT = micOn ? this.gate.talk : 0, faceT = faceOn ? this.faceGate.talk : 0;
    let level = 0, talk = 0;
    if (a.source === 'mic') { level = mic; talk = micT; }
    else if (a.source === 'face') { level = face; talk = faceT; }
    else if (a.source === 'either') { level = Math.max(mic, face); talk = Math.max(micT, faceT); }
    else if (micOn && faceOn) { level = Math.min(mic, face); talk = Math.min(micT, faceT); }   // both must agree
    else { level = micOn ? mic : face; talk = micOn ? micT : faceT; }   // only one available: use it
    pose.mouthLevel = level;
    pose.talk = talk;
    this.meterLevel = level;   // drawn in frame: this runs on every timer tick too, and only drawn frames are seen
  }
  drawMouthMeter(level, micRunning, faceRunning) {
    const a = this.settings.audio, el = $('mic');
    const showMic = micRunning && a.source !== 'face', showFace = faceRunning && a.source !== 'mic';
    el.style.display = showMic || showFace ? 'block' : 'none';
    if (!showMic && !showFace) return;
    const clamp = (v) => `${Math.max(0, Math.min(100, v))}%`;
    const set = (name, show, value, quiet, loud) => {
      const row = el.querySelector(`[data-m="${name}"]`);
      row.style.display = show ? 'flex' : 'none';
      if (!show) return;
      row.querySelector('.fill').style.width = clamp(value);
      row.querySelector('.tick.quiet').style.left = clamp(quiet);
      row.querySelector('.tick.loud').style.left = clamp(loud);
    };
    const db = (v) => ((v + 80) / 80) * 100;
    set('mic', showMic, db(this.gate.db), db(a.quietDb), db(a.loudDb));
    set('face', showFace, this.faceGate.jaw * 100, a.faceQuiet * 100, a.faceLoud * 100);
    const label = this.mic.suspended && showMic ? t('click page to enable mic') : [t('closed'), t('talking'), t('loud')][level];
    if (label !== this._micLabel) { $('mic-state').textContent = label; this._micLabel = label; }
  }

  /** Load / unload the body tracker to match the arm settings. */
  /**
   * The tracking engine (~4 MB) and models load on the first webcam start, not with the page,
   * so visitors who never start the webcam don't download them.
   */
  loadTracker() {
    this.trackerReady ||= this.tracker.init().then(() => {this.trackerModeChanged?.();return this.applyArms()}).catch((e) => {
      this.trackerReady = null;   // let the next Start webcam try again
      console.error(e);
      this.status(t('Face tracking failed to load: {error}', { error: e.message }), 'err');
      throw e;
    });
    return this.trackerReady;
  }

  async applyArms() {
    this.abortTrackerTest?.();
    const a = this.settings.arms;
    const needBody = a.enabled || this.settings.tracking.torsoEnabled || this.settings.legs.enabled;
    if (!a.enabled) this.armFilter.reset();
    if (!this.tracker.fileset) return;   // not loaded yet: applied when the webcam first starts
    try {
      if (needBody && this.tracker.poseQuality !== a.quality) this.status(`Carregando rastreamento corporal (${a.quality})…`, 'warn');
      await this.tracker.setPose(needBody ? a.quality : null);
      const useHands=()=>a.enabled&&a.depthEnabled!==false&&a.handDepth;
      await this.tracker.setHands(useHands());
      if(useHands()&&!this.tracker.handTask&&!this.tracker.handRequest)
        this.toast('Detector de mãos indisponível. Usando a profundidade do pulso.',true);
      if (!this.tracker.running) this.status('Ready. Press Start webcam at the top.', 'warn');
    } catch (e) {
      console.error(e);
      this.toast(`Falha no rastreamento corporal: ${e.message}`, true);
    }
  }

  drawPreview(pose) {
    const tr = this.settings.tracking;
    if (!tr.showPreview) return;
    const tk = this.tracker;
    const lost = !tk.landmarks;
    drawOverlay($('overlay'), tk.frame, lost ? tk.lastLandmarks : tk.landmarks, { style: tr.overlay, lost });
    if ((pose.arms||pose.legs||tr.torsoEnabled) && tr.overlay !== 'off') {
      drawBody($('overlay'), tk.poseImage, { minVisibility: this.settings.arms.minVisibility, arms: pose.arms, legs:pose.legs, torso:tr.torsoEnabled, mirror: tr.mirror });
    }
    const deg = (r) => `${Math.round((r * 180) / Math.PI)}°`;
    const tag = $('preview-tag');
    const text = !lost
      ? `${t('tracking  ·  turn {yaw}  nod {pitch}  tilt {roll}', { yaw: deg(pose.headYaw), pitch: deg(pose.headPitch), roll: deg(pose.headRoll) })}${pose.blinkL || pose.blinkR ? `  ·  ${t('blink')}` : ''}`
      : pose.lost ? t('face lost: holding pose') : t('no face');
    if (tag.textContent !== text) tag.textContent = text;
    tag.classList.toggle('lost', lost);
  }

  calibrate() {
    const r = this.tracker.raw;
    if (!r) return this.toast(t('Start the webcam and face the camera first'), true);
    this.settings.tracking.neutral = { yaw: r.yaw, pitch: r.pitch, roll: r.roll, x: r.x, y: r.y,
      gazeX: r.gazeX, gazeY: r.gazeY,
      gazeLX: r.gazeLX, gazeLY: r.gazeLY, gazeRX: r.gazeRX, gazeRY: r.gazeRY, browL: r.browL, browR: r.browR, smile: r.smile, blinkL: r.blinkL, blinkR: r.blinkR };   // your resting face, for the designed face
    this.save();
    this.toast(t('Calibrated: this is now your neutral pose'));
  }

  // ---------------------------------------------------------------- settings files
  async exportSettings() {
    const name = 'mc-skin-vtuber-studio';
    // 'minecraft-vtuber' is the file format's id, shared with the website: keep it so files move both ways.
    const out = { app: 'minecraft-vtuber', version: 2, name, settings: this.settings, skin: this.skin.dataURL, cape: this.cape?.dataURL ?? null };
    // Include an uploaded background if it's a reasonable size.
    if (this.bg.blob && this.bg.blob.size <= 20e6) {
      out.background = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(this.bg.blob); });
    }
    download(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }), `${name.replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-') || 'avatar'}.json`);
  }
  importSettings() { $('file-settings').click(); }
  async applyImported(file) {
    try {
      if (file.size > 30e6) throw new Error(t('that file is too big'));
      const json = JSON.parse(await file.text());
      if (!json || typeof json !== 'object') throw new Error(t('not a settings file'));
      if (json.kind === 'motion') return this.rec.importJson(json, file.name.replace(/\.json$/i, ''));   // a recording's motion file
      const imported = mergeImported(json.settings ?? json);
      // Only embedded images: a file shouldn't make the page fetch things from elsewhere.
      if (json.skin && !DATA_IMAGE.test(json.skin)) throw new Error(t('the skin in this file is not an embedded PNG'));
      if (json.background && !/^data:(image|video)\//.test(json.background)) throw new Error(t('the background in this file is not embedded'));
      const skin = json.skin ? await skinFromDataURL(json.skin) : null;
      const bg = json.background ? await (await fetch(json.background)).blob() : null;
      Object.assign(this.settings, imported);
      if (skin) { this.skin = skin; storeSkin(skin.dataURL); }
      if ('cape' in json) storeCape(json.cape && DATA_IMAGE.test(json.cape) ? json.cape : null);
      if (bg) {
        await saveBackgroundFile(bg);
        if (this.serverSync) await uploadBackground(bg).catch(() => {});
      }
      this.saveAndReload();
    } catch (e) { this.toast(t('Could not import: {error}', { error: e.message }), true); }
  }
  async resetAll() {
    if (!(await ask(t('Reset all settings to defaults? (Your skin is kept.)'), { ok: t('Reset'), danger: true }))) return;
    this.settings = DEFAULTS();
    this.newInstallDefaults();
    this.saveAndReload();
  }

  saveAndReload() {
    if(!saveSettings(this.settings,true))throw Error('Não foi possível salvar as configurações.');
    sessionStorage.setItem('mcvt.preferLocal', '1');   // this copy is newer than the server's
    location.reload();
  }

  // ---------------------------------------------------------------- input & HUD
  setupInput() {
    $('ui-toggle').addEventListener('click', () => this.toggleUi());
    const tip = $('blink-tip');
    tip.querySelector('.x').addEventListener('click', () => tip.classList.remove('show'));
    tip.querySelector('.open').addEventListener('click', () => { tip.classList.remove('show'); this.studio.toggle(true); });
    // Touch screens (no keys): the Poses button opens a row of pose buttons, which stay usable with the GUI hidden.
    const list = $('pose-list');
    this.renderPoseBar();
    list.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b?.dataset.pose) this.togglePose(b.dataset.pose);
      else if (b?.dataset.emote) this.playEmote(b.dataset.emote);
    });
    $('poses-btn').addEventListener('click', () => {
      list.hidden = !list.hidden;
      $('poses-btn').setAttribute('aria-expanded', String(!list.hidden));
      $('poses-btn').classList.toggle('on', !list.hidden);
    });
    $('btn-cam').addEventListener('click', () => this.toggleCamera());
    $('btn-cal').addEventListener('click', () => this.calibrate());
    $('btn-rec').addEventListener('click', () => this.rec.toggleRecord());
    $('btn-tl').addEventListener('click', () => this.timeline.show());
    this.recButton = (on) => { $('btn-rec').textContent = on ? `■ ${t('Stop recording')}` : `● ${t('Record')}`; $('btn-rec').classList.toggle('on', on); };
    $('file-skin').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) this.loadSkinFile(f); e.target.value = ''; });
    $('file-cape').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) this.loadCapeFile(f); e.target.value = ''; });
    $('file-settings').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) this.applyImported(f); e.target.value = ''; });
    $('file-bg').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) this.setBackgroundFile(f); e.target.value = ''; });
    let depth = 0;
    window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; $('drop').classList.add('show'); });
    window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').classList.remove('show'); } });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault(); depth = 0; $('drop').classList.remove('show');
      const f = e.dataTransfer.files[0];
      if (f) this.loadImageFile(f);
    });
    window.addEventListener('keydown', (e) => {
      if (e.target.matches?.('input,select,textarea,[contenteditable=true]') || e.defaultPrevented || document.querySelector('dialog[open]')) return;   // no poses/emotes behind a pop-up
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;   // Shift+H, Ctrl+H etc. can be hotkeys
      if (plain && (e.key === 'h' || e.key === 'H')) this.toggleUi();
      if (plain && (e.key === 'c' || e.key === 'C')) this.calibrate();
      const k = !e.repeat && hotkey(e)?.toLowerCase();
      // In the desktop app the system hands global hotkeys to electron/main.js instead.
      if (!k || this.registeredKeys?.has(k) || (IS_ELECTRON && isGlobalKey(hotkey(e)))) return;
      const s = this.settings, run = (key) => {
        if (key === s.recording.key?.toLowerCase()) { this.rec.toggleRecord(); return true; }
        const pose = this.allPoses().find((p) => s.poses.keys[p.id]?.toLowerCase() === key);
        if (pose) this.togglePose(pose.id);
        const emote = s.emotes.list.find((em) => s.emotes.keys[em.id]?.toLowerCase() === key);
        if (emote) this.playEmote(emote.id);
        const cam = this.allCameras().find((c) => s.cameras.keys[c.id]?.toLowerCase() === key);
        if (cam) this.useCamera(cam.id);
        return !!(pose || emote || cam);
      };
      // Keys saved by older versions are the typed character ('!', a numpad '1', a letter on an AZERTY keyboard):
      // when nothing has this key, the character typed is tried too.
      // (Shift+letter or Shift+digit is its own key now, so it isn't also the plain one.)
      const old = e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && !(e.shiftKey && /^[a-z0-9]$/i.test(e.key)) && e.key.toLowerCase();
      if (!run(k) && old && old !== k) run(old);
    });
  }
  /** Show an emote by the head, here and in OBS. */
  playEmote(id) {
    const def = this.settings.emotes.list.find((e) => e.id === id);
    if (!def) return;
    this.emotes.play(def, performance.now());
    if (!this.overlay) this.link?.send({ type: 'emote', id });
    this.rec?.noteEmote(id);   // saved in the recording, if one is going
  }
  allPoses() { return [...POSES, ...this.settings.poses.custom]; }
  /** The touch-screen pose bar's buttons: the poses, then the emotes. Names as text, never HTML. */
  renderPoseBar() {
    const button = (text, title) => Object.assign(document.createElement('button'), { type: 'button', textContent: text, title });
    $('pose-list').replaceChildren(...this.allPoses().map((p) => {
      const b = button(t(p.short || p.label), t(p.label));
      b.dataset.pose = p.id;
      b.classList.toggle('on', this.poses.active === p.id);
      b.setAttribute('aria-pressed', String(this.poses.active === p.id));
      return b;
    }), ...this.settings.emotes.list.map((e) => { const b = button(t(e.name), t('Emote: {name}', { name: t(e.name) })); b.dataset.emote = e.id; return b; }));
  }
  /** Poses were added, renamed or deleted: redraw everything that lists them. */
  posesChanged() { this.save(); this.renderPoseBar(); this.renderPoseSettings?.(); this.updatePoseButtons?.(); }

  /** The + button: count down (time to get into position), then save the tracked arms as your own pose. Again cancels. */
  addPose() {
    if (this.capLeft != null) { clearTimeout(this._capT); this.capLeft = null; this.updatePoseButtons?.(); return this.toast(t('Cancelled')); }
    if (!this.tracker.running || !this.settings.arms.enabled) return this.toast(t('Start the webcam with arm tracking on first'), true);
    this.capLeft = Math.max(0, Math.round(this.settings.poses.captureDelay));
    const tick = () => {
      this.updatePoseButtons?.();
      if (this.capLeft > 0) { this.toast(t('Hold your pose: saving in {n}…', { n: this.capLeft })); this.capLeft--; this._capT = setTimeout(tick, 1000); return; }
      this.capLeft = null;
      const arms = this.tracked && capturePose(this.tracked, this.settings);
      if (!arms) { this.updatePoseButtons?.(); return this.toast(t('No arms in view: step back so the camera sees them'), true); }
      const p = { id: `my-${Date.now().toString(36)}`, label: t('My pose {n}', { n: this.settings.poses.custom.length + 1 }), arms };
      this.settings.poses.custom.push(p);
      this.settings.poses.keys[p.id] = '';
      this.posesChanged();
      this.toast(t('Saved "{name}". Rename it or give it a key under Preset poses', { name: p.label }));
    };
    tick();
  }
  deletePose(id) {
    if (this.poses.active === id) this.togglePose(id);
    const s = this.settings.poses;
    s.custom = s.custom.filter((p) => p.id !== id);
    delete s.keys[id];
    this.posesChanged();
  }

  /** Preset poses: a key or the panel button turns one on; again (or another pose) turns it off. */
  togglePose(id) {
    this.poses.toggle(id);
    this.updatePoseButtons?.();
    for (const b of $('pose-list').children) {
      const on = b.dataset.pose === this.poses.active;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }
  /** Hide / show all controls (H, or the Hide GUI button on touch screens). */
  toggleUi() {
    const hidden = document.body.classList.toggle('hide-ui');
    $('ui-toggle').setAttribute('aria-pressed', String(hidden));
    $('ui-toggle').textContent = hidden ? t('Show GUI') : t('Hide GUI');
  }
  status(text, level = 'ok', quiet = false) {
    if (quiet && this._statusText === text) return;
    this._statusText = text;
    $('status-text').textContent = text;
    $('status').className = `hud ${level}`;
  }
  toast(text, error = false) {
    const el = $('toast');
    el.textContent = text;
    el.style.color = error ? '#ff8c96' : '';
    el.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => el.classList.remove('show'), 2600);
  }
}

const app = new App();
window.app = app;
app.init().then(()=>{ window.foxUpdates?.healthy().catch(console.warn); }).catch((e) => {
  console.error(e);
  // No WebGL (graphics driver broken or blocked) is the usual reason the page stops here: say what to do.
  const gl = /WebGL/i.test(e.message);
  app.status(gl ? t('Could not start 3D graphics (WebGL). Update your graphics drivers and restart your computer, then try again.') : t('Error: {error}', { error: e.message }), 'err');
});
