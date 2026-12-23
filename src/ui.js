// Settings panel (lil-gui). Every change writes into app.settings and calls back into the app.
import GUI from 'lil-gui';
import {trackingPanel} from './tracking-panel.mjs';
import { hotkey, isGlobalKey } from './poses.js';
import { t, LANGS, choice, lang, setLang } from './i18n.js';
import {profile} from './cpm-motion.js';
export function buildGui(app) {
  const s = app.settings;
  const gui = new GUI({ title: 'Opções', autoPlace: false });
  const rebuild = () => { app.rebuildModel(); app.save(); };
  const relight = () => { app.applyLighting(); app.save(); };
  const rescene = () => { app.applyScene(); app.save(); };
  const save = () => app.save();


  // Language first, and named in English too, so it can be found in a language you can't read.
  gui.add({ lang: choice }, 'lang', { [t('Auto (system language)')]: '', ...Object.fromEntries(Object.entries(LANGS).map(([k, v]) => [v, k])) })
    .name(lang === 'en' ? 'Language' : t('Language')+' (Language)').onChange(v=>{app.save();setLang(v);});

  // ---- Inputs (webcam and microphone)
  const fEngine=gui.addFolder(lang==='pt-BR'?'Modelo de tracking':'Tracking model');
  const syncMode=trackingPanel(app,fEngine,lang==='pt-BR');
  const fIn = gui.addFolder(lang==='pt-BR'?'Webcam e prévia':t('Inputs'));
  const restartCam = () => { save(); if (app.tracker.running) app.startCamera(); };
  app.deviceCtrl = fIn.add(s.tracking, 'deviceId', app.camOptions || { [t('Default camera')]: '' }).name(t('Camera')).onChange(restartCam);
  fIn.add(s.perf, 'cameraFps', { [t('30 fps')]: 30, [t('60 fps (if your webcam supports it)')]: 60 }).name(t('Webcam frame rate')).onChange(restartCam);
  fIn.add(s.perf, 'cameraRes', { [t('640×480 (faster)')]: '480p', [t('1280×720')]: '720p' }).name(t('Webcam resolution')).onChange(restartCam);
  const fMic = gui.addFolder(lang==='pt-BR'?'Microfone e fala':t('Mouth (mic + face)'));
  app.micDeviceCtrl = fMic.add(s.audio, 'deviceId', app.micOptions || { [t('Default microphone')]: '' }).name(t('Microphone')).onChange(() => { save(); if (app.mic.running) app.startMic(); });
  app.micButton = fMic.add({ toggle: () => app.toggleMic() }, 'toggle').name(app.mic.running ? t('Stop microphone') : t('Start microphone'));
  fMic.add(s.audio, 'noiseSuppression').name(t('Noise suppression')).onChange(() => { save(); if (app.mic.running) app.startMic(); });

  // ---- Skin
  const fSkin = gui.addFolder('Arquivo do avatar');
  fSkin.add({ upload: () => app.pickSkinFile() }, 'upload').name('Abrir PNG ou CPM…');
  const back=fSkin.add({back:()=>app.leaveCPM()}, 'back').name('Voltar ao PNG');
  const native=fSkin.addFolder('CPM · animações nativas');
  const motion=s.cpmMotion;
  native.add(motion,'enabled').name('Ativar animações CPM').onChange(save);
  native.add(motion,'idle').name('Repouso nativo do CPM').onChange(save);
  native.add(motion,'gain',0,4,.05).name('Sensibilidade das pupilas').onChange(save);
  native.add(motion,'jawGain',0,3,.05).name('Abertura da boca').onChange(save);
  native.add(motion,'invertX').name('Inverter olhar X').onChange(save);
  native.add(motion,'invertY').name('Inverter olhar Y').onChange(save);
  const map=native.addFolder('Vincular animações');
  let bound=null;
  app.refreshMotion=()=>{
    if(bound && bound===app.cpm)return;
    bound=app.cpm;
    for(const ctrl of [...map.controllers])ctrl.destroy();
    if(!bound){map.hide();return;}
    map.show();
    const p=profile(bound,s),choices={'Automático':'auto','Desligado':'off'};
    for(const clip of bound.def.clips)choices['#'+clip.id+' · '+clip.name]=clip.id;
    for(const [id,title] of Object.entries({horizontal:'Pupilas X',vertical:'Pupilas Y',blink:'Piscar',mouth:'Falar',extra:'Expressão extra'})){
      const opts={...choices};if(id==='extra')delete opts['Automático'];
      map.add(p,id,opts).name(title).onChange(save);
    }
    map.add(p,'extraValue',0,1,.01).name('Quadro da expressão').onChange(save);
  };
  app.refreshMotion();
  const uv=native.addFolder('Olhos e boca na textura');
  uv.add(motion,'paint').name('Completar canais ausentes').onChange(save);
  for(const [id,title,min,max] of [['eyeGap','Distância do centro',.2,3.8],['eyeY','Altura dos olhos',.25,7.75],['eyeWidth','Largura dos olhos',.5,3.8],['eyeHeight','Altura da pupila',.5,3.5],['mouthY','Posição da boca',1,7.8],['mouthWidth','Largura da boca',.8,4]]){
    uv.add(motion,id,min,max,.05).name(title).onChange(save);
  }
  const cpm = fSkin.addFolder('CPM · rosto sobreposto').close();
  cpm.add(s.model,'cpmFace').name('Sobrepor olhos e boca').onChange(on=>{
    if (on && !s.face.rig.useEyes && !s.face.rig.useMouth) {
      s.face.rig.useEyes=s.face.rig.useMouth=true;
      app.rigCtrls?.forEach(ctrl=>ctrl.updateDisplay());
    }
    save();
  });
  cpm.add(s.model,'cpmFaceY',-12,24,.05).name('Altura').onChange(save);
  cpm.add(s.model,'cpmFaceZ',-8,20,.01).name('Profundidade').onChange(save);
  cpm.add(s.model,'cpmFaceScale',.1,4,.01).name('Tamanho').onChange(save);
  const width=fSkin.add(s.skin, 'arms', { 'Automático': 'auto', 'Clássico (4px)': 'classic', 'Fino (3px)': 'slim' }).name('Braços da skin PNG').onChange(rebuild);
  const resetPNG=fSkin.add({ reset: () => app.resetSkin() }, 'reset').name('Restaurar skin padrão');

  // ---- Cape
  const fCape = gui.addFolder(t('Cape'));
  fCape.add({ open: () => app.capePicker.toggle(true) }, 'open').name(t('🧥 Choose cape…'));
  fCape.add({ upload: () => app.pickCapeFile() }, 'upload').name(t('📁 Upload cape PNG…'));
  fCape.add(s.cape, 'name').name(t('Wearing')).disable().listen();
  fCape.add(s.cape, 'show').name(t('Show cape')).onChange(save);
  fCape.add(s.cape, 'tilt', 0, 30, 0.5).name(t('Hang angle (°)')).onChange(save);
  fCape.add(s.cape, 'thickness', 0, 2, 0.05).name(t('Thickness (px)')).onChange(save);
  fCape.add(s.cape, 'physics', 0, 3, 0.05).name(t('Swing (0 = stiff)')).onChange(save);
  fCape.add({ remove: () => app.removeCape() }, 'remove').name(t('Remove cape'));

  // ---- Model
  const fModel = gui.addFolder(lang==='pt-BR'?'Corpo e camadas':t('Model'));
  fModel.add(s.model, 'showOuter').name(t('Outer layer (hat/jacket)')).onChange(rebuild);
  fModel.add(s.model, 'transparent').name(t('Transparent pixels')).onChange(rebuild);
  fModel.add(s.model, 'outerStyle', { [t('3D voxels')]: 'voxel', [t('Flat (vanilla)')]: 'flat' }).name(t('Outer layer style')).onChange(rebuild);
  fModel.add(s.model, 'outerThickness', 0.25, 2, 0.05).name(t('Outer layer depth')).onChange(() => app.rebuildModel()).onFinishChange(rebuild);
  fModel.add(s.model, 'shading', { [t('Lit')]: 'lit', [t('Unlit (flat colours)')]: 'unlit' }).name(t('Shading')).onChange(rebuild);
  fModel.add(s.model, 'roughness', 0, 1, 0.01).name(t('Surface roughness')).onChange(rebuild);
  fModel.add(s.model, 'showLegs').name(t('Show legs')).onChange(rebuild);
  fModel.add(s.model, 'elbows').name(t('Bendable elbows')).onChange(rebuild);
  fModel.add(s.model, 'elbowRow', 1, 10, 1).name(t('Elbow joint row (0 = shoulder)')).onChange(rebuild);
  fModel.add(s.model, 'hair').name(t('Hair motion (head outer layer)')).onChange(rebuild);
  fModel.add(s.model, 'hairAmount', 0, 3, 0.05).name(t('Hair motion amount')).onChange(save);
  // Which outer-layer pixels trail: e.g. glasses or a mask stay put while the hair swings.
  const hairEdit=fModel.add({ open: () => app.hairEditor.toggle(true) }, 'open').name(t('Choose which pixels move…'));
  fModel.add(s.model, 'scale', 0.3, 3, 0.01).name(t('Model scale')).onChange(rebuild);

  // ---- Faces
  const fFace = gui.addFolder(lang==='pt-BR'?'Expressões da skin PNG':t('Expressions (faces)'));
  fFace.add({ open: () => app.studio.toggle(true) }, 'open').name(t('Open face designer'));
  app.rigCtrls = [fFace.add(s.face.rig, 'useEyes').name(t('Use designed eyes')).onChange(save), fFace.add(s.face.rig, 'useMouth').name(t('Use designed mouth')).onChange(save)];
  fFace.add({ open: () => app.editor.toggle(true) }, 'open').name(t('Simple face editor (paints the skin)'));


  // ---- Nametag
  const fTag = gui.addFolder(t('Nametag'));
  fTag.add(s.nametag, 'enabled').name(t('Show nametag')).onChange(save);
  fTag.add(s.nametag, 'text').name(t('Name')).onChange(save);
  fTag.add(s.nametag, 'mode', {
    [t('Static (billboard)')]: 'static',
    [t('Rotate (follow head yaw)')]: 'rotate',
    [t('Flat 3D (attached to head)')]: 'flat3d',
  }).name(t('Attach mode')).onChange(save);
  fTag.add(s.nametag, 'font', { [t('Minecraft')]: 'minecraft', [t('Clean')]: 'clean' }).name(t('Font')).onChange(save);
  fTag.add(s.nametag, 'scale', 0.3, 3, 0.05).name(t('Size')).onChange(save);
  fTag.add(s.nametag, 'offsetY', 0, 24, 0.5).name(t('Height above head')).onChange(save);
  fTag.add(s.nametag, 'fontSize', 16, 128, 1).name(t('Text sharpness')).onChange(save);
  fTag.addColor(s.nametag, 'color').name(t('Text colour')).onChange(save);
  fTag.addColor(s.nametag, 'bgColor').name(t('Background colour')).onChange(save);
  fTag.add(s.nametag, 'bgAlpha', 0, 1, 0.01).name(t('Background opacity')).onChange(save);
  fTag.add(s.nametag, 'shadow').name(t('Text drop shadow')).onChange(save);
  fTag.close();

  fMic.add(s.audio, 'mouthOff').name(t('Disable mouth')).onChange(save);
  fMic.add(s.audio, 'source', {
    [t('Mic or face (either opens it)')]: 'either',
    [t('Mic and face must agree')]: 'both',
    [t('Microphone only')]: 'mic',
    [t('Face tracking only')]: 'face',
  }).name(t('Mouth source')).onChange(save);
  fMic.add(s.audio, 'gain', -20, 30, 0.5).name(t('Mic boost (dB)')).onChange(save);
  fMic.add(s.audio, 'quietDb', -90, -5, 0.5).name(t('Talking threshold (dB)')).onChange(save);
  fMic.add(s.audio, 'loudDb', -80, 0, 0.5).name(t('Loud threshold (dB)')).onChange(save);
  fMic.add(s.audio, 'faceQuiet', 0.02, 0.9, 0.01).name(t('Face: talking threshold')).onChange(save);
  fMic.add(s.audio, 'faceLoud', 0.05, 1, 0.01).name(t('Face: wide-open threshold')).onChange(save);
  fMic.add(s.audio, 'holdMs', 0, 500, 10).name(t('Keep mouth open (ms)')).onChange(save);

  // ---- Tracking
  fIn.add(s.tracking,'adaptive').name('Filtro adaptativo').onChange(save);
  const fTrack = gui.addFolder(lang==='pt-BR'?'Cabeça e piscadas':t('Face tracking'));
  fIn.add(s.tracking, 'showPreview').name(t('Show webcam preview')).onChange(() => { app.applyScene(); save(); });
  fIn.add(s.tracking, 'overlay', { [t('Face outline')]: 'contours', [t('Full mesh')]: 'mesh', [t('Points')]: 'points', [t('Off')]: 'off' }).name(t('Tracking overlay')).onChange(save);
  fIn.add(s.tracking, 'previewSize', { [t('Small')]: 'small', [t('Medium')]: 'medium', [t('Large')]: 'large' }).name(t('Preview size')).onChange(() => { app.applyScene(); save(); });
  fIn.add(s.tracking, 'previewOnStream').name(t('Keep preview when UI hidden')).onChange(() => { app.applyScene(); save(); });
  fIn.add(s.tracking, 'mirror').name(t('Mirror (like a mirror)')).onChange(save);
  fTrack.add(s.tracking, 'smoothing', 0, 0.95, 0.01).name(t('Smoothing')).onChange(save);
  fTrack.add(s.tracking, 'headSensitivity', 0.2, 2.5, 0.05).name(t('Head sensitivity')).onChange(save);
  fTrack.add(s.tracking, 'tiltAmount', 0, 2, 0.05).name(lang==='pt-BR'?'Inclinação lateral da cabeça':t('Tilt amount (ear to shoulder)')).onChange(save);
  fTrack.add(s.tracking, 'maxSpeed', 1, 20, 0.5).name(t('Max head turn speed')).onChange(save);
  fTrack.add(s.tracking, 'returnAfter', 0, 30, 0.5).name(t('Face lost: re-centre after (s, 0 = never)')).onChange(save);
  fTrack.add(s.tracking, 'pitchInvert').name(t('Invert nod')).onChange(save);
  fTrack.add(s.tracking, 'blinkThreshold', 0.1, 0.9, 0.01).name(t('Blink threshold')).onChange(save);
  fTrack.add(s.tracking, 'autoBlink').name(t('Auto-blink')).onChange(save);
  fTrack.add(s.tracking, 'detectBlinks').name(t('Detect my blinks')).onChange(save);
  const pngWinks=fTrack.add(s.tracking,'winks').name('Piscar um olho de cada vez').onChange(on=>{
    if(on){s.tracking.detectBlinks=true;app.refreshGui();}save();
  });
  const fTorso=gui.addFolder('Torso');
  fTorso.add(s.tracking,'torsoSensitivity',.2,2.5,.05).name('Sensibilidade do torso').onChange(save);
  fTorso.add(s.tracking,'torsoSmoothing',0,.95,.01).name('Suavização do torso').onChange(save);
  const fLegs=gui.addFolder('Pernas');
  fLegs.add(s.legs,'sensitivity',.2,2.5,.05).name('Sensibilidade das pernas').onChange(save);
  fLegs.add(s.legs,'smoothing',0,.95,.01).name('Suavização das pernas').onChange(save);
  // ---- Arms
  const fArms = gui.addFolder(lang==='pt-BR'?'Braços e mãos':t('Arm & hand tracking'));
  const reArms = () => { save(); app.applyArms(); };
  fArms.add(s.arms,'sensitivity',.2,2.5,.05).name('Sensibilidade dos braços').onChange(save);
  fArms.add(s.arms,'smoothing',0,.95,.01).name('Suavização dos braços').onChange(save);
  app.bodyQuality=fIn.add(s.arms, 'quality', { [t('Lite (fast)')]: 'lite', [t('Full (more accurate)')]: 'full' }).name(t('Body tracker')).onChange(reArms);
  fArms.add(s.arms, 'aim', { [t('Shoulder -> wrist')]: 'wrist', [t('Shoulder -> elbow')]: 'elbow' }).name(t('No elbows: arm points at')).onChange(save);
  fArms.add(s.arms, 'handTwist').name(t('Hand rotation twists arm')).onChange(save);
  fArms.add(s.arms, 'twistAmount', 0, 1.5, 0.05).name(t('Twist amount')).onChange(save);
  fArms.add(s.arms, 'twistOffset', -180, 180, 5).name(t('Hand twist offset (°)')).onChange(save);
  fArms.add(s.arms, 'depth', 0, 1.5, 0.05).name(lang==='pt-BR'?'Alcance em profundidade':t('Forward/back reach')).onChange(save);
  const palms=fArms.add(s.arms,'handDepth').name('Detectar mão próxima').onChange(reArms);
  app.refreshDepth=()=>palms.disable(s.arms.depthEnabled===false);
  app.refreshDepth();
  fArms.add(s.arms,'screenLock',0,1,.01).name('Seguir prévia 2D').onChange(save);
  syncMode();
  fIn.add(s.arms, 'minVisibility', 0.2, 0.95, 0.01).name('Visibilidade mínima').onChange(save);
  fTorso.add(s.tracking, 'lean', 0, 3, 0.05).name('Inclinação do torso').onChange(save);
  fTorso.add(s.tracking, 'bodyFollow', 0, 0.8, 0.01).name('Seguir cabeça se perder ombros').onChange(save);
  fArms.close();

  // ---- Hotkeys, for poses and emotes alike. Click a box, then press the key or combo (or the Stream Deck button
  // that sends it); Backspace clears it. In the desktop app, combos with Ctrl/Alt/Win also work while
  // another app is focused. A hotkey does one thing: giving it to another pose or emote moves it there.
  const electron = app.globalKeys || /Electron\//.test(navigator.userAgent);
  const keysTitle = electron ? t('Hotkeys (combos work in other apps too)') : t('Hotkeys');
  // While you press a new hotkey, the desktop app lets go of the global ones, so pressing one records it instead.
  const pauseGlobal = (paused) => { if (electron) app.link?.send({ type: 'hotkeys', paused }); };
  const keyLabel = (k) => (k?.length === 1 ? k.toUpperCase() : k);   // older saves: 'q'
  const owners = () => [...app.allPoses().map((p) => [s.poses.keys, p.id, p.label]), ...s.emotes.list.map((e) => [s.emotes.keys, e.id, e.name]),
    ...app.allCameras().map((c) => [s.cameras.keys, c.id, c.label]), [s.recording, 'key', t('Record / stop')]];
  app.refreshKeys = () => {
    for (const c of gui.controllersRecursive()) if ([s.poses.keys, s.emotes.keys, s.cameras.keys, s.recording].includes(c.object)) c.updateDisplay();
    app.updatePoseButtons?.(); app.updateEmoteButtons?.(); app.updateCameraButtons?.(); app.updateRecName?.();
  };
  const keyBox = (folder, keys, id, label) => {
    keys[id] ??= '';
    const ctrl = folder.add(keys, id).name(label);
    ctrl.$input.readOnly = true;
    ctrl.$input.placeholder = t('click, then press keys');
    ctrl.$input.addEventListener('focus', () => pauseGlobal(true));
    ctrl.$input.addEventListener('blur', () => pauseGlobal(false));
    ctrl.$input.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') return;
      e.preventDefault();
      const key = e.key === 'Backspace' || e.key === 'Delete' ? '' : hotkey(e);
      if (key === null) return;   // only modifiers so far: wait for the key
      if(key==='G')return app.toast('G abre o menu de gestos.',true);
      if (/^[HC]$/.test(key)) return app.toast(t('{key} is already used (H hides the panel, C calibrates)', { key }), true);
      if(key&&app.gestureMenu?.taken(key.toLowerCase()))return app.toast('Atalho em uso por um gesto CPM.',true);
      const other = key && owners().find(([ks, oid]) => !(ks === keys && oid === id) && ks[oid]?.toLowerCase() === key.toLowerCase());
      if (other) { other[0][other[1]] = ''; app.toast(t('{key} moved from "{name}"', { key, name: t(other[2]) })); }
      keys[id] = key;
      if (key && electron && !isGlobalKey(key)) app.toast(t('{key} works while the app is focused. For other apps or a Stream Deck, add Ctrl or Alt', { key }));
      app.refreshKeys(); save();
      ctrl.$input.blur();   // one press sets it
    });
  };
  // A grid of big buttons (poses, emotes), each with its hotkey in the corner.
  const tile = (text, title, onclick, key) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text; b.title = `${title}${key ? `  [${key}]` : ''}`; b.onclick = onclick;
    if (key) b.append(Object.assign(document.createElement('kbd'), { textContent: key }));
    return b;
  };
  const grid = (folder) => { const g = document.createElement('div'); g.className = 'pose-grid'; folder.$children.append(g); return g; };

  // ---- Preset poses: yours after the built-in ones, and + to save your current pose.
  const fPoses = gui.addFolder(t('Preset poses'));
  const poseGrid = grid(fPoses);
  app.updatePoseButtons = () => poseGrid.replaceChildren(...app.allPoses().map((p) => {
    const on = app.poses.active === p.id, b = tile(t(p.short || p.label), on ? t('Stop: {name}', { name: t(p.label) }) : t(p.label), () => app.togglePose(p.id), keyLabel(s.poses.keys[p.id]));
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    return b;
  }), Object.assign(tile(app.capLeft != null ? String(app.capLeft) : '+',
    app.capLeft != null ? t('Saving your pose… click to cancel') : t('Save your current pose (after {n} s)', { n: s.poses.captureDelay }),
    () => app.addPose()), { className: 'add' }));
  fPoses.add(s.poses, 'captureDelay', 0, 15, 1).name(t('+ countdown (seconds)')).onChange(() => { save(); app.updatePoseButtons(); });
  const fMine = fPoses.addFolder(t('My poses'));
  const fKeys = fPoses.addFolder(keysTitle);
  // Rebuilt when you add, rename or delete one of your poses.
  app.renderPoseSettings = () => {
    for (const f of [fMine, fKeys]) for (const c of [...f.controllers]) c.destroy();
    fMine.show(s.poses.custom.length > 0);
    for (const p of s.poses.custom) {
      fMine.add(p, 'label').name(t('Name')).onFinishChange(() => { p.label = p.label.trim() || t('My pose'); app.posesChanged(); });
      fMine.add({ x: () => app.deletePose(p.id) }, 'x').name(t('Delete "{name}"', { name: p.label }));
    }
    for (const p of app.allPoses()) keyBox(fKeys, s.poses.keys, p.id, t(p.label));
  };
  app.renderPoseSettings();
  app.updatePoseButtons();

  // ---- Emotes (emotes.js): a grid like the poses; + makes a new one in the emote editor.
  const fEmo = gui.addFolder(t('Emotes'));
  const emoteGrid = grid(fEmo);
  app.updateEmoteButtons = () => emoteGrid.replaceChildren(
    ...s.emotes.list.map((e) => tile(t(e.name), t('Play "{name}"', { name: t(e.name) }), () => app.playEmote(e.id), keyLabel(s.emotes.keys[e.id]))),
    Object.assign(tile('+', t('Make a new emote'), () => app.emoteEditor.create()), { className: 'add' }));
  fEmo.add({ open: () => app.emoteEditor.toggle(true) }, 'open').name(t('Open emote editor'));
  const fEmoKeys = fEmo.addFolder(keysTitle);
  // Rebuilt when the emote editor adds, removes or renames one.
  app.renderEmotes = () => {
    for (const c of [...fEmoKeys.controllers]) c.destroy();
    for (const e of s.emotes.list) keyBox(fEmoKeys, s.emotes.keys, e.id, t(e.name));
    app.updateEmoteButtons();
    app.renderPoseBar?.();
  };
  app.renderEmotes();

  // ---- Recording (recorder.js, tlpanel.js)
  const fRec = gui.addFolder(t('Recording'));
  const recBtn = fRec.add({ x: () => app.rec.toggleRecord() }, 'x');
  app.updateRecName = () => {
    const key = keyLabel(s.recording.key);
    recBtn.name(`${t('Record / stop')}${key ? `  [${key}]` : ''}`);
    document.getElementById('btn-rec').title = key ? t('Record your motion and mic. Hotkey: {key}', { key }) : t('Record your motion and mic');
  };
  fRec.add({ x: () => app.timeline.show() }, 'x').name(t('Show / hide timeline'));
  keyBox(fRec, s.recording, 'key', t('Record / stop hotkey'));
  app.updateRecName();

  // ---- Animation
  const fAnim = gui.addFolder(t('Idle animation'));
  fAnim.add(s.animation, 'breathing', 0, 3, 0.05).name(t('Breathing')).onChange(save);
  fAnim.add(s.animation, 'idleSway', 0, 3, 0.05).name(t('Arm sway')).onChange(save);
  fAnim.add(s.animation, 'talkBob', 0, 3, 0.05).name(t('Talking head bob')).onChange(save);
  fAnim.add(s.animation, 'elbowBend', 0, 120, 1).name(t('Resting elbow bend (°)')).onChange(save);
  fAnim.close();

  // ---- Lighting
  const fLight = gui.addFolder(t('Lighting'));
  fLight.add(s.lighting, 'exposure', 0.2, 2.5, 0.01).name(t('Exposure')).onChange(relight);
  fLight.addColor(s.lighting, 'ambientColor').name(t('Ambient colour')).onChange(relight);
  fLight.add(s.lighting, 'ambientIntensity', 0, 3, 0.01).name(t('Ambient intensity')).onChange(relight);
  fLight.addColor(s.lighting, 'skyColor').name(t('Sky colour')).onChange(relight);
  fLight.addColor(s.lighting, 'groundColor').name(t('Ground bounce colour')).onChange(relight);
  fLight.add(s.lighting, 'hemiIntensity', 0, 3, 0.01).name(t('Sky/ground intensity')).onChange(relight);
  fLight.add(s.lighting, 'shadows').name(t('Shadows')).onChange(relight);
  fLight.add(s.lighting, 'shadowStrength', 0, 1, 0.01).name(t('Shadow strength')).onChange(relight);
  fLight.add(s.lighting, 'showHelpers').name(t('Show light positions')).onChange(relight);
  fLight.add({ add: () => addLight('directional') }, 'add').name(t('+ Add directional light'));
  fLight.add({ add: () => addLight('point') }, 'add').name(t('+ Add point light'));
  const lightFolders = [];
  function addLight(type) {
    s.lighting.lights.push({ name: type === 'point' ? t('Point light {n}', { n: s.lighting.lights.length + 1 }) : t('Directional light {n}', { n: s.lighting.lights.length + 1 }), type, color: '#ffffff', intensity: type === 'point' ? 1.5 : 1, x: 20, y: 30, z: 30, castShadow: false, range: 0 });
    relight(); renderLights();
  }
  function renderLights() {
    while (lightFolders.length) lightFolders.pop().destroy();
    s.lighting.lights.forEach((l, i) => {
      if (l.enabled === undefined) l.enabled = true;
      const f = fLight.addFolder(t('Light: {name}', { name: t(l.name) }));
      lightFolders.push(f);
      f.add(l, 'enabled').name(t('On')).onChange(relight);
      f.addColor(l, 'color').name(t('Colour')).onChange(relight);
      f.add(l, 'intensity', 0, 6, 0.01).name(t('Intensity')).onChange(relight);
      f.add(l, 'x', -100, 100, 0.5).name(t('Position X (left/right)')).onChange(relight);
      f.add(l, 'y', -20, 120, 0.5).name(t('Position Y (height)')).onChange(relight);
      f.add(l, 'z', -100, 100, 0.5).name(t('Position Z (front/back)')).onChange(relight);
      f.add(l, 'castShadow').name(t('Casts shadows')).onChange(relight);
      if (l.type === 'point') f.add(l, 'range', 0, 200, 1).name(t('Range (0 = infinite)')).onChange(relight);
      f.add({ rm: () => { s.lighting.lights.splice(i, 1); relight(); renderLights(); } }, 'rm').name(t('Remove light'));
      f.close();
    });
  }
  app.renderLights = renderLights;
  renderLights();
  fLight.close();

  // ---- Scene
  const fScene = gui.addFolder(t('Scene & camera'));
  fScene.add(s.scene, 'background', { [t('Solid colour')]: 'color', [t('Image / video')]: 'image', [t('Green screen')]: 'green', [t('Transparent')]: 'transparent' }).name(t('Background')).onChange((v) => { rescene(); if (v === 'image' && !app.bg.hasSource(s.scene)) app.pickBackgroundFile(); });
  fScene.addColor(s.scene, 'bgColor').name(t('Background colour')).onChange(rescene);
  fScene.add({ up: () => app.pickBackgroundFile() }, 'up').name(t('Upload background image / video…'));
  fScene.add(s.scene, 'bgFit', { [t('Fill (crop)')]: 'cover', [t('Fit (letterbox)')]: 'contain', [t('Stretch')]: 'stretch', [t('Centre (original size)')]: 'center', [t('Tile')]: 'tile' }).name(t('Image fit')).onChange(rescene);
  fScene.add(s.scene, 'bgBlur', 0, 30, 0.5).name(t('Image blur')).onChange(rescene);
  fScene.add(s.scene, 'bgDim', 0, 0.9, 0.01).name(t('Image darken')).onChange(rescene);
  fScene.add({ rm: () => app.removeBackground() }, 'rm').name(t('Remove background image'));
  fScene.add(s.scene, 'floor').name(t('Floor shadow')).onChange(rescene);
  fScene.add(s.scene, 'fov', 10, 70, 1).name(t('Field of view')).onChange(rescene);
  fScene.add(s.scene, 'lockCamera').name(t('Lock camera (no drag)')).onChange(rescene);
  app.followCtrl = fScene.add(s.scene, 'follow').name(t('Camera follows your face')).onChange((v) => {
    if (v) app.anchorFollow(); else s.scene.camera = app.stage.getCamera();
    rescene();
  });
  fScene.close();

  // ---- Camera presets: the built-in views, then yours; + saves the camera as it is now (place, field of view, face follow).
  const fCams = gui.addFolder(t('Camera presets'));
  const camGrid = grid(fCams);
  app.updateCameraButtons = () => camGrid.replaceChildren(
    ...app.allCameras().map((c) => tile(t(c.label), c.title || t(c.label), () => app.useCamera(c.id), keyLabel(s.cameras.keys[c.id]))),
    Object.assign(tile('+', t('Save the current camera'), () => app.addCamera()), { className: 'add' }));
  const fMyCams = fCams.addFolder(t('My camera presets'));
  const fCamKeys = fCams.addFolder(keysTitle);
  // Rebuilt when you add, rename or delete one of your camera presets.
  app.renderCameraSettings = () => {
    for (const f of [fMyCams, fCamKeys]) for (const c of [...f.controllers]) c.destroy();
    fMyCams.show(s.cameras.custom.length > 0);
    for (const c of s.cameras.custom) {
      fMyCams.add(c, 'label').name(t('Name')).onFinishChange(() => { c.label = c.label.trim() || t('My camera'); app.camerasChanged(); });
      fMyCams.add({ x: () => app.deleteCamera(c.id) }, 'x').name(t('Delete "{name}"', { name: c.label }));
    }
    for (const c of app.allCameras()) keyBox(fCamKeys, s.cameras.keys, c.id, t(c.label));
  };
  app.renderCameraSettings();
  app.updateCameraButtons();

  // ---- Performance
  const fPerf = gui.addFolder(t('Performance'));
  const perf = () => { app.applyPerf(); save(); };
  fPerf.add(s.perf, 'showFps').name(t('Show FPS counter')).onChange(perf);
  fPerf.add({ go: () => app.fastPreset() }, 'go').name(t('Fast preset (slower PCs)'));
  fPerf.add(s.perf, 'bodyEvery', { [t('Every frame')]: 1, [t('Every 2nd frame')]: 2, [t('Every 3rd frame')]: 3 }).name(t('Arm tracking runs')).onChange(perf);
  fPerf.add(s.perf, 'renderScale', 0.25, 1, 0.05).name(t('Render resolution')).onChange(perf);
  fPerf.add(s.perf, 'fpsCap', 30, 240, 5).name(t('Max render FPS')).onChange(perf);
  fPerf.add(s.perf, 'shadowSize', { [t('Low (512)')]: 512, [t('Medium (1024)')]: 1024, [t('High (2048)')]: 2048, [t('Ultra (4096)')]: 4096 }).name(t('Shadow quality')).onChange(relight);
  fPerf.close();
  const updater=window.foxUpdates;
  let fUpdate;
  if(updater){
    const word=(pt,en)=>lang==='pt-BR'?pt:en;
    fUpdate=gui.addFolder(word('Atualizações','Updates'));
    const info={enabled:true,status:'…',check:()=>updater.check().then(render).catch(failed)};
    const auto=fUpdate.add(info,'enabled').name(word('Atualizar ao fechar','Update on exit')).onChange(v=>updater.setEnabled(v).then(render).catch(failed));
    const status=fUpdate.add(info,'status').name(word('Versão','Version')).disable();
    const meter=document.createElement('progress');
    meter.max=100;
    meter.setAttribute('aria-label',word('Progresso da atualização','Update progress'));
    meter.style.cssText='width:calc(100% - 16px);height:12px;accent-color:#42daee;margin:3px 8px 5px';
    meter.hidden=true;
    fUpdate.$children.append(meter);
    const check=fUpdate.add(info,'check').name(word('Verificar agora','Check now'));
    const failed=()=>app.toast(word('Não foi possível consultar o atualizador.','Could not check for updates.'),true);
    function render(s){
      const labels={idle:word('Automática','Automatic'),off:word('Desligada','Off'),portable:word('Só na instalada','Installed app only'),
        checking:word('Verificando…','Checking…'),current:word('Atualizado','Up to date'),
        loading:word('Baixando ','Downloading ')+s.detail+'%',ready:word('Pronta ao sair','Ready on exit'),
        rollback:word('Versão restaurada','Previous version restored'),desktop:word('Instalador necessário','Installer required'),
        error:word('Falha na consulta','Check failed')};
      const changed=info.status!==labels[s.status];
      info.enabled=s.installed&&s.enabled;info.status=labels[s.status];
      auto.disable(!s.installed).updateDisplay();
      status.name(s.current).updateDisplay();
      meter.hidden=!['checking','loading','ready'].includes(s.status);
      if(s.status==='checking')meter.removeAttribute('value');
      else meter.value=s.status==='ready'?100:Number(s.detail)||0;
      status.domElement.title=s.status==='ready'?'FoxVoxel '+s.detail:info.status;
      check.disable(!info.enabled||['checking','loading','ready'].includes(s.status));
      if(changed&&s.status==='ready')app.toast('FoxVoxel '+s.detail+word(' será aplicado ao sair.',' will be applied on exit.'));
      if(changed&&s.status==='desktop')app.toast(word('Componentes do Windows mudaram. Baixe o instalador no itch.io.','Windows components changed. Get the installer on itch.io.'));
      if(changed&&s.status==='rollback')app.toast(word('Atualização com falha. Versão anterior restaurada.','Update failed. Previous version restored.'),true);
    }
    updater.onState(render);
    updater.read().then(render).catch(failed);
  }

  // ---- OBS
  const fObs = gui.addFolder(t('OBS (Browser Source)'));
  const obsInfo = { status: '', url: '' };
  const statusCtrl = fObs.add(obsInfo, 'status').name(t('Overlays in OBS')).disable();
  const urlCtrl = fObs.add(obsInfo, 'url').name(t('Browser Source URL')).disable();
  app.obsStatus = () => {
    const l = app.link;
    if (!l) obsInfo.status = app.hostedObs ? t('off until you copy the overlay URL') : t('needs the local server');
    else if (!l.connected && !app.overlays) obsInfo.status = l.constructor.name === 'Link' ? t('server not reachable') : t('connecting…');
    else if (!app.overlays) obsInfo.status = t('none connected');
    else {
      const n = app.overlays;
      obsInfo.status = l.direct === undefined ? t('{n} connected', { n }) : l.direct >= n ? t('{n} connected (direct)', { n }) : t('{n} connected (relayed, lower frame rate)', { n });
    }
    obsInfo.url = app.overlayUrl || (app.hostedObs ? t('(press Copy overlay URL)') : t('(run the local server)'));
    statusCtrl.updateDisplay(); urlCtrl.updateDisplay();
  };
  app.obsStatus();
  fObs.add({ copy: () => app.copyOverlayUrl() }, 'copy').name(t('Copy overlay URL'));
  if (app.hostedObs) fObs.add({ x: () => app.newOverlayLink() }, 'x').name(t('New overlay link (if it leaked)'));
  fObs.add(s.obs, 'transparent').name(t('Transparent background in OBS')).onChange(save);
  // The overlay in its own window, on green, for Window Capture (OBS, Discord, Zoom, ...).
  fObs.add({ x: () => window.open('/overlay?green', 'output', 'width=1280,height=720') }, 'x').name(t('Open output window'));

  // ---- Accessibility
  const fA11y = gui.addFolder(t('Accessibility'));
  // Zooms the whole panel (index.html: --ui-scale), so controls grow with their text and stay usable.
  // Clamped: a settings file with a huge size would push the slider (and Reset) off the screen.
  const textSize = () => document.documentElement.style.setProperty('--ui-scale', Math.min(2, Math.max(0.8, +s.accessibility.textSize || 1)));
  fA11y.add(s.accessibility, 'textSize', 0.8, 2, 0.05).name(t('Text size')).onChange(() => { textSize(); save(); });
  textSize();
  // For people with one eye: it drives both of the avatar's eyes, so there are no separate winks to track.
  const oneEye = () => pngWinks.disable(!!s.accessibility.oneEye);
  fA11y.add(s.accessibility, 'oneEye', { [t('Both eyes')]: '', [t('My left eye only')]: 'left', [t('My right eye only')]: 'right' })
    .name(t('Eye tracking')).onChange(() => { oneEye(); save(); });
  oneEye();

  // ---- Presets
  const fPre = gui.addFolder(t('Save / load files'));
  fPre.add({ x: () => app.exportSettings() }, 'x').name(t('Export settings file'));
  fPre.add({ x: () => app.importSettings() }, 'x').name(t('Import settings file'));
  fPre.add({ x: () => app.resetAll() }, 'x').name(t('Reset everything'));
  fPre.close();

  // Every section starts closed.
  for (const f of gui.foldersRecursive()) f.close();
  fSkin.open();
  fEngine.open();
  // Use the same eligibility rules for browsing, searching and clearing a search.
  const onlyPNG=new Set([width,hairEdit,resetPNG,fFace,fCape,pngWinks,...fModel.controllers.filter(c=>
    ['transparent','outerStyle','outerThickness','hair','hairAmount'].includes(c.property))]);
  const onlyCPM=new Set([native,cpm,back]);
  const available=item=>item===fMine?s.poses.custom.length>0:item===fMyCams?s.cameras.custom.length>0:!(app.cpm?onlyPNG:onlyCPM).has(item);
  const updateMode=()=>{
    if(app.cameraCPM!==!!app.cpm){app.cameraCPM=!!app.cpm;app.renderCameraSettings();app.updateCameraButtons();}
    pngWinks.disable(!!s.accessibility.oneEye);
  };
  addSearch(gui, {
    Avatar: [fSkin, fModel, fCape, fFace, fTag, fPoses, fEmo, fAnim],
    Captura: [fEngine, fTrack, fArms, fTorso, fLegs, fIn, fMic, fRec],
    Cena: [fCams, fScene, fLight],
    Sistema: [fUpdate, fObs, fPerf, fA11y, fPre].filter(Boolean),
  }, app, available, updateMode);
  return gui;
}

/** A search box at the top: shows only settings (or whole sections) whose name matches, with their sections open. */
function addSearch(gui, groups, app, available, updateMode) {
  const box = document.createElement('input');
  box.type = 'search'; box.className = 'gui-search'; box.placeholder = 'Buscar em todas as opções…';
  box.setAttribute('aria-label', box.placeholder);
  const bar = document.createElement('div'); bar.className = 'sections';
  gui.$children.prepend(box,bar);
  let section = 'Avatar';
  function select(key) {
    section = key;
    for (const button of bar.children) button.setAttribute('aria-pressed',String(button.textContent === key));
    for (const folder of gui.folders) folder.show(available(folder)&&groups[key].includes(folder));
  }
  for (const [key,folders] of Object.entries(groups)) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = key; bar.append(b);
    for (const folder of folders) gui.$children.append(folder.domElement);
    b.onclick = () => { box.value = ''; clear(); select(key); };
  }
  select(section);
  const plain = value => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  let wasOpen = null;   // which sections were open before searching, to put back when the box is cleared
  // hit: this folder's title (or a parent's) matched, so everything inside shows.
  const filter = (folder, q, hit) => {
    let any = false;
    for (const f of folder.folders) {
      if(!available(f)){f.hide();continue;}
      const self = hit || plain(f._title).includes(q), v = filter(f, q, self) || self;
      f.show(v); f.open(v); any ||= v;
    }
    for (const c of folder.controllers) { const v = available(c)&&(hit || plain(c._name+' '+c.property).includes(q)); c.show(v); any ||= v; }
    return any;
  };
  function clear() {
    for (const c of gui.controllersRecursive()) c.show(available(c));
    for (const f of gui.foldersRecursive()) {
      f.show(available(f));
      if(wasOpen)f.open(wasOpen.get(f)??false);
    }
    wasOpen = null;
    select(section);
  }
  function search() {
    const q = plain(box.value.trim());
    if (!q) return clear();
    wasOpen ||= new Map(gui.foldersRecursive().map(f => [f, !f._closed]));
    for (const b of bar.children) b.setAttribute('aria-pressed','false');
    filter(gui, q, false);
  }
  box.addEventListener('input',search);
  app.refreshSearch = ()=>{ updateMode();search(); };
}
