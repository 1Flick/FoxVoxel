// Builds a 3D Minecraft character from a skin as voxel geometry.
// Units: 1 world unit = 1 Minecraft pixel. The model faces +Z, Y is up,
// feet at y = 0. The character's right side is at -X.
import { makeEars } from './fox.js';
import * as THREE from 'three';
import { updateCPM } from './cpm.js';
import { composeState, skinTone, HEAD_SIDES } from './faces.js';
import { Nametag } from './nametag.js';
import { FaceRig, rigInput, mouthRow } from './facerig.js';

/**
 * The six faces of a Minecraft "box UV" part of size W×H×D texels.
 * su/sv: offset of the face's strip inside the part's texture block.
 * cell(i, j): which grid cell (cx, cy, cz) texture pixel (i, j) of the strip belongs to.
 */
export function faceSpecs(W, H, D) {
  return [
    { name: 'right',  axis: 0, sign: -1, su: 0,         sv: D, cols: D, rows: H, cell: (i, j) => [0, H - 1 - j, i] },
    { name: 'front',  axis: 2, sign: 1,  su: D,         sv: D, cols: W, rows: H, cell: (i, j) => [i, H - 1 - j, D - 1] },
    { name: 'left',   axis: 0, sign: 1,  su: D + W,     sv: D, cols: D, rows: H, cell: (i, j) => [W - 1, H - 1 - j, D - 1 - i] },
    { name: 'back',   axis: 2, sign: -1, su: 2 * D + W, sv: D, cols: W, rows: H, cell: (i, j) => [W - 1 - i, H - 1 - j, 0] },
    { name: 'top',    axis: 1, sign: 1,  su: D,         sv: 0, cols: W, rows: D, cell: (i, j) => [i, H - 1, j] },
    { name: 'bottom', axis: 1, sign: -1, su: D + W,     sv: 0, cols: W, rows: D, cell: (i, j) => [i, 0, j] },
  ];
}

// Part layout: size in MC pixels, base/outer texture origins, and the box's
// min corner relative to its pivot group. Arms get their width at build time.
function partDefs(slim) {
  const aw = slim ? 3 : 4;
  return {
    head:     { size: [8, 8, 8],   uv: [0, 0],   outer: [32, 0],  min: [-4, 0, -4],      inflate: 0.5 },
    body:     { size: [8, 12, 4],  uv: [16, 16], outer: [16, 32], min: [-4, 0, -2],      inflate: 0.25 },
    rightArm: { size: [aw, 12, 4], uv: [40, 16], outer: [40, 32], min: [-aw / 2, -10, -2], inflate: 0.25 },
    leftArm:  { size: [aw, 12, 4], uv: [32, 48], outer: [48, 48], min: [-aw / 2, -10, -2], inflate: 0.25 },
    rightLeg: { size: [4, 12, 4],  uv: [0, 16],  outer: [0, 32],  min: [-2, -12, -2],    inflate: 0.25 },
    leftLeg:  { size: [4, 12, 4],  uv: [16, 48], outer: [0, 48],  min: [-2, -12, -2],    inflate: 0.25 },
  };
}

const _c = new THREE.Color();
const _idleQ = new THREE.Quaternion(), _armQ = new THREE.Quaternion();
function srgb(r, g, b) { _c.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace); return [_c.r, _c.g, _c.b]; }

class GeoBuffer {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.idx = []; this.seeIdx = []; }
  // One axis-aligned face of a box centred at c with half-sizes hs.
  // alpha < 1: drawn blended, after all the solid faces (seeIdx).
  boxFace(c, hs, axis, sign, color, alpha = 1) {
    const a1 = (axis + 1) % 3, a2 = (axis + 2) % 3;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    if (sign < 0) corners.reverse();
    const base = this.pos.length / 3;
    const n = [0, 0, 0]; n[axis] = sign;
    for (const [s1, s2] of corners) {
      const p = [c[0], c[1], c[2]];
      p[axis] += sign * hs[axis];
      p[a1] += s1 * hs[a1];
      p[a2] += s2 * hs[a2];
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(n[0], n[1], n[2]);
      this.col.push(color[0], color[1], color[2], alpha);
    }
    (alpha < 1 ? this.seeIdx : this.idx).push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  box(c, hs, color) { for (let a = 0; a < 3; a++) { this.boxFace(c, hs, a, 1, color); this.boxFace(c, hs, a, -1, color); } }
  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 4));
    g.setIndex(this.idx.concat(this.seeIdx));
    g.addGroup(0, this.idx.length, 0);   // the avatar's materials: [solid, see-through]
    if (this.seeIdx.length) g.addGroup(this.idx.length, this.seeIdx.length, 1);
    g.computeBoundingSphere();
    return g;
  }
}

/** Sets up a body part's mesh: its see-through pixels cast no shadow (it would be a solid one, right on the skin under them). */
function setupMesh(mesh, name) {
  mesh.castShadow = mesh.receiveShadow = true;
  // All shadow casters share one depth material, so it's set for every group.
  mesh.onBeforeShadow = (_r, _o, _c, _sc, _g, depth, group) => { depth.depthWrite = depth.colorWrite = group?.materialIndex !== 1; };
  mesh.onAfterShadow = (_r, _o, _c, _sc, _g, depth) => { depth.depthWrite = depth.colorWrite = true; };
  mesh.renderOrder = 1;   // blended over the designed face's inner plane (0), under its outer one (2)
  mesh.name = name;
}

/** Builds base + outer layer geometry for one body part. texels: note each outer vertex's texel (for addHairSkin). */
function buildPart(def, skin, opts, texels = false) {
  const s = skin.scale, e = 1 / s;               // texels per MC pixel, MC pixels per texel
  const [W, H, D] = def.size.map((v) => v * s);  // grid size in texels
  const dims = def.size;                           // size in world units
  const P0 = def.min;
  const img = skin.data;
  const px = (x, y) => { const k = (y * img.width + x) * 4; return [img.data[k], img.data[k + 1], img.data[k + 2], img.data[k + 3]]; };
  const buf = new GeoBuffer();
  const specs = faceSpecs(W, H, D);

  // ---- Base layer: one voxel per surface cell, each face coloured by its own texture pixel.
  // Transparent pixels (opts.transparent) leave a hole; Minecraft itself draws the base layer opaque.
  // Through a hole you see the inside of the part: the materials draw both sides of every face.
  const cells = new Map();
  const [bu, bv] = def.uv.map((v) => v * s);
  for (const f of specs) {
    for (let j = 0; j < f.rows; j++) for (let i = 0; i < f.cols; i++) {
      const [r, g, b, a] = px(bu + f.su + i, bv + f.sv + j);
      if (opts.transparent && a < 128) continue;
      const cell = f.cell(i, j);
      const key = cell[0] + W * (cell[1] + H * cell[2]);
      let entry = cells.get(key);
      if (!entry) cells.set(key, (entry = { cell, faces: {} }));
      entry.faces[f.axis * 2 + (f.sign > 0 ? 1 : 0)] = srgb(r, g, b);
    }
  }
  const hsBase = [e / 2, e / 2, e / 2];
  for (const { cell, faces } of cells.values()) {
    const c = [0, 1, 2].map((a) => P0[a] + (cell[a] + 0.5) * e);
    for (const [fk, color] of Object.entries(faces)) {
      const axis = fk >> 1, sign = fk & 1 ? 1 : -1;
      buf.boxFace(c, hsBase, axis, sign, color);
    }
  }

  // ---- Outer layer (hat / jacket / sleeves / trousers). Semi-transparent pixels are see-through, like in Minecraft.
  const outerStart = buf.pos.length / 3, outerTexels = [];   // per outer vertex: the texel (x, y) it shows
  if (opts.showOuter) {
    const [ou, ov] = def.outer.map((v) => v * s);
    const t = opts.outerThickness;
    const center = dims.map((d, a) => P0[a] + d / 2);
    for (const f of specs) {
      const a1 = (f.axis + 1) % 3, a2 = (f.axis + 2) % 3;
      const surface = P0[f.axis] + (f.sign > 0 ? dims[f.axis] : 0);
      for (let j = 0; j < f.rows; j++) for (let i = 0; i < f.cols; i++) {
        const tx = ou + f.su + i, ty = ov + f.sv + j, [r, g, b, a] = px(tx, ty);
        if (!a) continue;
        const color = srgb(r, g, b), before = buf.pos.length / 3;
        const cell = f.cell(i, j);
        const c = [0, 1, 2].map((ax) => P0[ax] + (cell[ax] + 0.5) * e);
        if (opts.outerStyle === 'voxel') {
          c[f.axis] = surface + f.sign * t / 2;
          const hs = [0, 0, 0];
          hs[f.axis] = t / 2; hs[a1] = e / 2; hs[a2] = e / 2;
          if (a === 255) buf.box(c, hs, color);
          else {
            // Only the faces you'd see from outside: walls between pixels, or the side on the skin, would show through.
            buf.boxFace(c, hs, f.axis, f.sign, color, a / 255);
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const ni = i + di, nj = j + dj;
              if (ni >= 0 && ni < f.cols && nj >= 0 && nj < f.rows && px(ou + f.su + ni, ov + f.sv + nj)[3]) continue;
              const d = f.cell(ni, nj).map((v, ax) => v - cell[ax]), axis = d.findIndex((v) => v);
              buf.boxFace(c, hs, axis, d[axis], color, a / 255);
            }
          }
        } else {
          // Vanilla style: a flat textured shell inflated slightly around the part.
          const inf = def.inflate;
          const k = dims.map((d) => (d + 2 * inf) / d);
          const hs = [0, 0, 0];
          hs[a1] = e / 2 * k[a1]; hs[a2] = e / 2 * k[a2];
          for (const ax of [a1, a2]) c[ax] = center[ax] + (c[ax] - center[ax]) * k[ax];
          c[f.axis] = surface + f.sign * inf;
          buf.boxFace(c, hs, f.axis, f.sign, color, a / 255);   // solid ones are seen from inside too (double-sided material)
        }
        if (texels) for (let k = before; k < buf.pos.length / 3; k++) outerTexels.push(tx, ty);
      }
    }
  }
  const geo = buf.toGeometry();
  geo.userData.outerStart = outerStart;   // vertices from here on are the outer layer (see addHairSkin)
  geo.userData.outerTexels = outerTexels;
  return geo;
}

/**
 * Fake elbow: every vertex above the middle of the joint row follows the upper arm
 * (bone 0), everything below follows the forearm (bone 1). The joint row's voxels
 * straddle that line, so that row of pixels stretches when the elbow bends.
 */
function addElbowSkin(geo, splitY) {
  const pos = geo.attributes.position;
  const idx = new Uint16Array(pos.count * 4), w = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    idx[i * 4] = pos.getY(i) > splitY - 1e-4 ? 0 : 1;
    w[i * 4] = 1;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w, 4));
}

/**
 * Hair: the head's base layer follows a fixed bone (0). The outer layer hangs from a chain of
 * bones that starts at the top of the head (bone 1) and goes down one pixel row per bone, each
 * vertex blended between the two nearest. Every chain bone bends a little, so the lower a
 * pixel is, the further it trails.
 */
const HAIR_ROWS = 8;
/**
 * Whether the head's outer-layer texel (x, y) of a skin at scale s keeps still with hair motion on.
 * still: model.hairStill, side -> n×n string of '0' (moves) / '1' (keeps still), painted in the hair editor.
 */
export function hairStillAt(still, s, x, y) {
  const rx = x / s - 32, ry = y / s;
  for (const [side, [su, sv]] of Object.entries(HEAD_SIDES)) {
    if (rx < su || rx >= su + 8 || ry < sv || ry >= sv + 8) continue;
    const p = still?.[side], m = Math.round(Math.sqrt(p?.length || 0));
    return !!m && p[Math.floor((ry - sv) * m / 8) * m + Math.floor((rx - su) * m / 8)] === '1';
  }
  return false;
}
/** still(x, y): whether the outer-layer vertex showing texel (x, y) keeps still. */
function addHairSkin(geo, still) {
  const pos = geo.attributes.position, start = geo.userData.outerStart, tex = geo.userData.outerTexels;
  const idx = new Uint16Array(pos.count * 4), w = new Float32Array(pos.count * 4);
  let x = -1, y = -1, keep = false;   // a pixel's vertices come in a row: look it up once per pixel
  for (let i = 0; i < pos.count; i++) {
    const j = 2 * (i - start);
    if (i >= start && (tex[j] !== x || tex[j + 1] !== y)) { x = tex[j]; y = tex[j + 1]; keep = still(x, y); }
    if (i < start || keep) { w[i * 4] = 1; continue; }
    const r = THREE.MathUtils.clamp(HAIR_ROWS - pos.getY(i), 0, HAIR_ROWS);   // rows below the top of the head
    const k = Math.min(Math.floor(r), HAIR_ROWS - 1), f = r - k;
    idx[i * 4] = 1 + k; idx[i * 4 + 1] = 2 + k;
    w[i * 4] = 1 - f; w[i * 4 + 1] = f;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w, 4));
}
// How the hair trails the head: spring stiffness (rad/s) and damping ratio (< 1 overshoots a little).
const HAIR_SPRING = 12, HAIR_DAMPING = 0.4;

/** Skins mesh to bones (children of mesh) in their current pose, which becomes the rest pose. */
function bindSkin(mesh, group, bones) {
  mesh.frustumCulled = false;
  group.add(mesh);
  group.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  group.remove(mesh);
}
// Cape: a 10×16×1 box, texture at (0,0) of a 64×32 cape image. Built facing +Z and
// turned around, so the texture's front (the design) faces away from the back.
const CAPE_DEF = { size: [10, 16, 1], uv: [0, 0], outer: [0, 0], min: [-5, -16, 0], inflate: 0 };
const DEG = Math.PI / 180;

const X_AXIS = new THREE.Vector3(1, 0, 0);
const _elbowIdle = new THREE.Quaternion();

/** The rigged avatar: pivot groups + meshes. The head is rebuilt per expression. */
export class Avatar {
  constructor() {
    this.root = new THREE.Group();
    // Double-sided: the insides of parts show through holes (transparent pixels) and inside the outer layer's shell.
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
    this.unlitMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    // [solid, see-through] pairs, for the geometry's two groups (GeoBuffer).
    const seeThrough = (m) => Object.assign(m.clone(), { transparent: true, alphaTest: 0.01, side: THREE.FrontSide });
    this.litPair = [this.material, seeThrough(this.material)];
    this.unlitPair = [this.unlitMaterial, seeThrough(this.unlitMaterial)];
    this.groups = {
      rightLeg: new THREE.Group(), leftLeg: new THREE.Group(), torso: new THREE.Group(),
      body: new THREE.Group(), rightArm: new THREE.Group(), leftArm: new THREE.Group(), head: new THREE.Group(),
      cape: new THREE.Group(),
    };
    const g = this.groups;
    g.rightLeg.position.set(-2, 12, 0);
    g.leftLeg.position.set(2, 12, 0);
    g.torso.position.set(0, 12, 0);
    g.head.position.set(0, 12, 0);
    this.root.add(g.rightLeg, g.leftLeg, g.torso);
    g.torso.add(g.body, g.rightArm, g.leftArm, g.head, g.cape);
    g.cape.position.set(0, 12, -2);              // hangs from the top of the back
    this.cape = null;
    this.capeSim = { x: 0, z: 0, vx: 0, vz: 0, yaw: 0, t: null };
    this.meshes = {};
    this.faceCache = new Map();
    this.faceKey = null;
    // Sits in world space (added to the scene by the host), positioned each frame from the head pivot.
    this.nametag = new Nametag();
    this.faceRig = new FaceRig();
    g.head.add(this.faceRig.inner.mesh);
  }

  build(skin, settings) {
    const m = settings.model;
    this.groups.leftLeg.position.x = 2; this.groups.rightLeg.position.x = -2;
    this.faceRig.mesh.position.set(0,4,4.005);
    this.faceRig.mesh.scale.setScalar(1);
    this.skin = skin;
    this.settings = settings;
    this.slim = settings.skin.arms === 'auto' ? skin.slim : settings.skin.arms === 'slim';
    const defs = partDefs(this.slim);
    // The fox's markings sit flush with the six boxes. Keep just a depth bias.
    if (skin.isDefault && m.otherOuterStyle != null && m.outerStyle === 'flat') {
      for (const part of Object.values(defs)) part.inflate = 0.009;
    }
    const aw = this.slim ? 3 : 4;
    this.groups.rightArm.position.set(-4 - aw / 2, 10, 0);
    this.groups.leftArm.position.set(4 + aw / 2, 10, 0);
    this.opts = { showOuter: m.showOuter, outerStyle: m.outerStyle, outerThickness: m.outerThickness, transparent: m.transparent };
    this.headDef = defs.head;
    this.tone = skinTone(skin, m.showOuter);   // the designed face's "cover" colour
    this.invalidateFaces();
    // Elbow joint: the row (counted from the shoulder, 0 = top) that stretches.
    // Arm groups pivot at the shoulder; the arm's top is at y = 2.
    const row = Math.max(1, Math.min(10, Math.round(m.elbowRow)));
    const splitY = 1.5 - row;                    // middle of the joint row
    this.elbows = {};this.knees = {};
    this.hairBones = null;
    for (const [name, def] of Object.entries(defs)) {
      const old = this.meshes[name];
      if (old) { old.skeleton?.dispose(); if (name !== 'head') old.geometry.dispose(); old.parent.remove(old); }
      const isArm = name === 'leftArm' || name === 'rightArm';
      const isLeg = name === 'leftLeg' || name === 'rightLeg';
      const jointed = isLeg || (isArm && m.elbows);
      const geo = name === 'head' ? new THREE.BufferGeometry()
        : buildPart(def, skin, this.opts);
      let mesh;
      if (jointed) {
        const pivot=isLeg?-5.5:splitY;
        addElbowSkin(geo, pivot);
        mesh = new THREE.SkinnedMesh(geo, this.material);
        const upper = new THREE.Bone(), elbow = new THREE.Bone();
        elbow.position.set(0, pivot, 0);
        upper.add(elbow);
        mesh.add(upper);
        bindSkin(mesh, this.groups[name], [upper, elbow]);
        (isLeg ? this.knees : this.elbows)[name.startsWith('left') ? 'left' : 'right'] = elbow;
      } else if (name === 'head' && m.hair) {
        // The head's geometry comes later (setFace), with addHairSkin's weights for these bones.
        mesh = new THREE.SkinnedMesh(geo, this.material);
        const bones = [new THREE.Bone()];
        mesh.add(bones[0]);
        for (let j = 0; j <= HAIR_ROWS; j++) {
          const b = new THREE.Bone();
          b.position.y = j ? -1 : HAIR_ROWS;    // the chain starts at the top of the head
          (j ? bones[j] : mesh).add(b);
          bones.push(b);
        }
        bindSkin(mesh, this.groups.head, bones);
        this.hairBones = bones.slice(2);        // every chain bone below the top one bends
      } else {
        mesh = new THREE.Mesh(geo, this.material);
      }
      setupMesh(mesh, name);
      this.meshes[name] = mesh;
      this.groups[name].add(mesh);
    }
    if (skin.isDefault && m.showOuter) {
      this.foxEars ||= makeEars(THREE);
      this.meshes.head.add(this.foxEars);
    } else this.foxEars?.removeFromParent();
    this.setFace({ eyeR: false, eyeL: false, mouth: 0 });
    this.placeOuterFace();
    this.buildCape();
    this.applyMaterial(settings);
    this.groups.rightLeg.visible = this.groups.leftLeg.visible = m.showLegs;
    this.root.scale.setScalar(m.scale);
  }

  /**
   * The designed face's outer plane (eyes / mouth set to the outer layer): just in front of the hat layer's front, as
   * buildPart places it. It stays on the head: the eyes and mouth never swing with hair motion.
   */
  placeOuterFace() {
    const o = this.opts, inf = this.headDef.inflate;
    const size = o.showOuter && o.outerStyle !== 'voxel' ? 8 + 2 * inf : 8;
    const z = 4 + (!o.showOuter ? 0 : o.outerStyle === 'voxel' ? o.outerThickness : inf) + 0.01;   // no hat layer: just over the inner plane
    this.faceRig.outer.setMesh(new THREE.PlaneGeometry(size, size).translate(0, 4, z));
    this.faceRig.outer.mesh.renderOrder = 2;
    this.groups.head.add(this.faceRig.outer.mesh);
  }

  /** cape: result of prepareCape(), or null for no cape. */
  setCape(cape) {
    this.cape = cape;
    this.buildCape();
    if (this.settings) this.applyMaterial(this.settings);
  }

  buildCape() {
    const old = this.meshes.cape;
    if (old) { old.geometry.dispose(); old.parent.remove(old); delete this.meshes.cape; }
    if (!this.cape || !this.opts) return;
    const geo = buildPart(CAPE_DEF, this.cape, { ...this.opts, showOuter: false });
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.rotation.y = Math.PI;
    setupMesh(mesh, 'cape');
    this.meshes.cape = mesh;
    this.groups.cape.add(mesh);
  }

  /** Spring-damped cape swing: reacts to body turns, lean and breathing. */
  updateCape(t, settings) {
    const g = this.groups, c = settings.cape, sim = this.capeSim;
    if (!this.meshes.cape) return;
    const dt = sim.t === null ? 0 : Math.min(0.1, Math.max(0, t - sim.t));
    sim.t = t;
    const yaw = g.torso.rotation.y;
    const yawVel = dt > 0 ? (yaw - sim.yaw) / dt : 0;
    sim.yaw = yaw;
    const k = c.physics;
    const sway = settings.animation.idleSway;
    // Outward angle: rest tilt + a gentle idle flutter + a kick when the body turns.
    const tx = c.tilt * DEG + Math.sin(t * 1.3) * 0.025 * sway * k + Math.min(Math.abs(yawVel) * 0.12 * k, 0.6);
    // Sideways: trails behind turns. The cape hangs off the torso, so it leans with the back.
    const tz = THREE.MathUtils.clamp(-yawVel * 0.1 * k, -0.5, 0.5);
    if (k <= 0 || dt === 0) { sim.x = tx; sim.z = tz; sim.vx = sim.vz = 0; }
    else {
      const stiff = 60, damp = 9;
      sim.vx += ((tx - sim.x) * stiff - sim.vx * damp) * dt; sim.x += sim.vx * dt;
      sim.vz += ((tz - sim.z) * stiff - sim.vz * damp) * dt; sim.z += sim.vz * dt;
    }
    sim.x = Math.max(sim.x, 1 * DEG);   // never swing into the body
    g.cape.rotation.set(sim.x, 0, sim.z);
    // Stretched rather than rebuilt: the texture layout assumes a 1-pixel-deep box. The front stays on the back.
    this.meshes.cape.scale.z = Math.max(c.thickness, 0.01);   // a scale of 0 breaks the lighting (normals can't be computed)
  }

  applyMaterial(settings) {
    const m = settings.model;
    for (const mat of this.litPair) mat.roughness = m.roughness;
    const mat = m.shading === 'unlit' ? this.unlitPair : this.litPair;
    for (const mesh of Object.values(this.meshes)) mesh.material = mat;
  }

  // ---- Face expressions -------------------------------------------------
  // Each combination of (right eye, left eye, mouth level) gets its own head
  // geometry, built from the skin with the painted expression faces applied.
  // Built on first use and cached, so switching is instant.

  invalidateFaces() {
    for (const geo of this.faceCache.values()) geo.dispose();
    this.faceCache.clear();
    this.faceKey = null;
  }

  setFace(state) {
    const mixed = !!state.designedEyes !== !!state.designedMouth;   // the face is split at the mouth's first row
    const key = `${+!!state.eyeR}${+!!state.eyeL}${state.mouth | 0}${+!!state.designedEyes}${+!!state.designedMouth}${mixed ? mouthRow(this.settings.face.rig) : ''}`;
    if (key === this.faceKey || !this.meshes.head) return;
    let geo = this.faceCache.get(key);
    if (!geo) {
      const data = composeState(this.skin, this.settings, state);
      geo = buildPart(this.headDef, { ...this.skin, data }, this.opts, !!this.hairBones);
      const still = this.settings.model.hairStill, s = this.skin.scale;
      if (this.hairBones) addHairSkin(geo, (x, y) => hairStillAt(still, s, x, y));
      delete geo.userData.outerTexels;   // only needed above: big on HD skins, and the shape stays cached
      this.faceCache.set(key, geo);
    }
    this.meshes.head.geometry = geo;
    this.faceKey = key;
  }

  /** pose: { headYaw, headPitch, headRoll, lean, blinkL, blinkR, mouthLevel, talk, t } */
  update(pose, settings) {
    const g = this.groups, a = settings.animation, tr = settings.tracking;
    const t = pose.t;
    const follow = tr.torsoEnabled===false ? 0 : tr.bodyFollow;
    const breath = Math.sin(t * 1.6) * 0.18 * a.breathing;
    const talk = pose.talk || 0;

    const yaw=pose.torsoYaw??pose.headYaw*follow;
    const roll=pose.torsoRoll??(pose.lean+pose.headRoll*.15*follow);
    g.torso.rotation.set(0,yaw,roll);
    g.torso.position.y = 12 + breath * 0.35;
    g.head.rotation.set(
      pose.headPitch + (tr.headEnabled===false ? 0 : talk) * (0.04 + Math.sin(t * 14) * 0.03) * a.talkBob,
      pose.headYaw - (tr.headEnabled===false ? 0 : yaw),
      pose.headRoll - (tr.headEnabled===false ? 0 : roll-pose.lean),
      'YXZ',
    );
    const sway = a.idleSway;
    g.rightArm.rotation.set(Math.sin(t * 0.9) * 0.05 * sway, 0, -0.06 - (Math.sin(t * 1.3) * 0.03 + breath * 0.1) * sway);
    g.leftArm.rotation.set(-Math.sin(t * 0.9) * 0.05 * sway, 0, 0.06 + (Math.sin(t * 1.3 + 1) * 0.03 + breath * 0.1) * sway);
    for(const side of ['left','right']){
      const leg=pose.legs?.[side];
      const hip=g[side+'Leg'].quaternion.identity(), knee=this.knees[side].quaternion.identity();
      if(leg?.w>0){hip.slerp(leg.q,leg.w);knee.slerp(leg.qe,leg.w);}
    }

    // Tracked arms: blend from the idle pose towards the tracked rotation.
    // Arm rotations come in avatar space; the arms hang off the torso, so undo its rotation.
    for (const side of ['left', 'right']) {
      const arm = pose.arms?.[side];
      if (!arm || arm.w < 0.001) continue;
      const group = side === 'left' ? g.leftArm : g.rightArm;
      _idleQ.copy(group.quaternion);
      _armQ.copy(g.torso.quaternion).invert().multiply(arm.q);
      group.quaternion.copy(_idleQ).slerp(_armQ, arm.w);
    }

    // Elbows: a slight idle bend, blended towards the tracked bend.
    for (const side of ['left', 'right']) {
      const bone = this.elbows?.[side];
      if (!bone) continue;
      const idle = THREE.MathUtils.degToRad(a.elbowBend) + Math.sin(t * 1.1 + (side === 'left' ? 1 : 0)) * 0.04 * sway;
      _elbowIdle.setFromAxisAngle(X_AXIS, -idle);
      const arm = pose.arms?.[side];
      bone.quaternion.copy(_elbowIdle);
      if (arm && arm.w > 0.001 && arm.qe) bone.quaternion.slerp(arm.qe, arm.w);
    }

    if (this.hairBones) this.updateHair(pose, settings.model.hairAmount);
    // The designed face takes over the eyes and mouth, over the skin with its Default face (not the Normal one).
    const rig = settings.face.rig;
    const noMouth = !!settings.audio?.mouthOff;   // Disable mouth: the skin's own mouth, nothing drawn over it
    g.cape.visible = !this.cpm && settings.cape.show;
    this.updateCape(t, settings);

    if (this.cpm) return updateCPM(this, settings, rig, rigInput(pose), noMouth, pose);
    this.faceRig.update(rig, rigInput(pose), this.tone, settings.model, noMouth);
    const eyes = !!rig?.useEyes, mouth = !!rig?.useMouth && !noMouth;
    this.setFace({ eyeR: !eyes && pose.blinkR, eyeL: !eyes && pose.blinkL, mouth: mouth ? 0 : pose.mouthLevel, designedEyes: eyes, designedMouth: mouth });
  }

  /**
   * Hair hangs from the top of the head: a springy copy of the head's rotation trails the real
   * one, and the difference bends the hair, so it leans away from each turn or nod and settles.
   */
  updateHair(pose, amount) {
    const target = [pose.headPitch, pose.headYaw, pose.headRoll + pose.lean];
    const h = (this.hair ||= { t: 0, x: [0, 0, 0], v: [0, 0, 0] });
    const dt = pose.t - h.t;
    h.t = pose.t;
    // First frame, or back after a pause: at rest. (dt 0: no time passed, nothing to step.)
    if (!(dt >= 0 && dt < 0.25)) { h.x = [...target]; h.v = [0, 0, 0]; }
    else for (let left = dt; left > 1e-6; left -= 1 / 120) {             // small steps keep the spring stable at low FPS
      const s = Math.min(left, 1 / 120);
      for (let a = 0; a < 3; a++) {
        h.v[a] += (HAIR_SPRING ** 2 * (target[a] - h.x[a]) - 2 * HAIR_DAMPING * HAIR_SPRING * h.v[a]) * s;
        h.x[a] += h.v[a] * s;
      }
    }
    // At amount 1 the bottom row leans at most ~17°; the bend is shared out along the chain.
    const bend = (a) => THREE.MathUtils.clamp(h.x[a] - target[a], -0.6, 0.6) * 0.5 * amount / this.hairBones.length;
    for (const b of this.hairBones) b.rotation.set(bend(0), bend(1), bend(2), 'YXZ');
  }

  /** Place the nametag in world space. Must run after update() and before render(). */
  updateNametag(camera, settings) {
    const n = settings.nametag;
    if (!n?.enabled) { this.nametag.group.visible = false; return; }
    // The typed name; else a username from settings imported from the website version; else "Player".
    const text = n.text?.trim() || settings.skin.username?.trim() || 'Player';
    this.nametag.group.visible = true;
    this.nametag.setText(text, {
      fontSize: n.fontSize, color: n.color, bgColor: n.bgColor,
      bgAlpha: n.bgAlpha, shadow: n.shadow, scale: n.scale, font: n.font,
    });
    this.root.updateMatrixWorld(true);
    this.nametag.update(this.groups.head, this.root.scale.x, n.mode, camera, n.offsetY);
  }
}
