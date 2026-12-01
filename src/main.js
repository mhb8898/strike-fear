import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Sfx } from "./audio.js?v=3";
import { Fx, SickShader, floorY } from "./fx.js?v=4";
import { BALLS } from "./balls.js?v=3";
import { makeIdentity, resetPool, poseHuman, poseFallen, faceFor, FACES, ACCESSORIES, PERSONALITIES } from "./people.js?v=12";
import { prepareTemplate, makeRigHuman, applyRig, partWorld, severLimb, restOnFloor } from "./rig.js?v=8";

// ?mh: skinned MakeHuman (MPFB) people from assets/human2.glb instead of the rigid ones
const MPFB = new URLSearchParams(location.search).has("mh");

// ------------------------------------------------------------ world constants (metres)
const LANE_HALF = 2.4;
const GUTTER_X = 2.95;           // centre of the gutter channel
const LANE_END = -59.5;          // deck ends, pit begins
const HEAD_Z = -54;
const ROW = 1.13, SPACING = 1.3;
const BALL_R = 0.5, HUMAN_R = 0.3, HUMAN_H = 1.7;
const OIL_END = -18;
const PIN_Z = 2.6;
const HAND_OFFSET = 1.2;
const BX_MAX = LANE_HALF - BALL_R - 0.05;
const RACK_Z = 12, RACK_Y = 1.45;
const LIFT_UP = 1.45;            // survivors are hauled this high (stays under the hood)

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// ------------------------------------------------------------ renderer / scene
const canvas = $("c");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030102);
scene.fog = new THREE.FogExp2(0x050203, 0.016);
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);

const dbgLight = new THREE.HemisphereLight(0xffffff, 0x666666, 2.5);
dbgLight.visible = false;
scene.add(dbgLight);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const sick = new ShaderPass(SickShader);
composer.addPass(sick);
composer.addPass(new OutputPass());

scene.add(new THREE.HemisphereLight(0x3a2638, 0x0a0505, 0.9));
const rackSpot = new THREE.SpotLight(0xffd2a0, 420, 0, 0.55, 0.55, 2);
rackSpot.position.set(0, 8, -51);
rackSpot.target.position.set(0, 0, -55.6);
rackSpot.castShadow = true;
rackSpot.shadow.mapSize.set(1024, 1024);
rackSpot.shadow.camera.near = 2; rackSpot.shadow.camera.far = 20;
rackSpot.shadow.bias = -0.0005;
scene.add(rackSpot, rackSpot.target);
const redLights = [];
for (const z of [-6, -20, -34, -46]) {
  const l = new THREE.PointLight(0xff2a14, 26, 0, 2);
  l.position.set(z % 4 === 0 ? 3.5 : -3.5, 4.5, z);
  scene.add(l); redLights.push(l);
}
const bowlerLight = new THREE.PointLight(0xffb070, 30, 0, 2);
bowlerLight.position.set(0, 5, 6);
scene.add(bowlerLight);
const faceLight = new THREE.PointLight(0xff4020, 0, 0, 2);
scene.add(faceLight);
const ballLight = new THREE.PointLight(0xff3018, 6, 6, 2);
scene.add(ballLight);
const selSpot = new THREE.SpotLight(0xfff0e0, 0, 0, 0.35, 0.6, 2);
selSpot.position.set(0, 5.5, RACK_Z - 2);
scene.add(selSpot, selSpot.target);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

// ------------------------------------------------------------ assets
const sfx = new Sfx();
const fx = new Fx(scene, camera, sfx);
const loader = new GLTFLoader();
const load = (n) => loader.loadAsync(`assets/${n}.glb?v=10`);

let humanTpl, mhTpl = null, mhDims = null, pinRoot, pinArmR, pinArmL, sweepBar, spectatorTpl;
const ballTpl = {}, gameBall = {}, rackBall = {};
let ballMesh = null;
const slots = [];         // 10 humans, one per rack spot
const spectators = [];

function need(root, name) {
  const o = root.getObjectByName(name);
  if (!o) throw new Error(`asset is missing node "${name}"`);
  return o;
}

async function loadAll() {
  const [h, p, b, a] = await Promise.all(["human", "pin", "ball", "alley"].map(load));
  a.scene.traverse((o) => {
    if (o.isMesh) {
      o.receiveShadow = true;
      if (o.material && o.material.map) { o.material.map.anisotropy = renderer.capabilities.getMaxAnisotropy(); o.material.roughness = 0.22; }
    }
  });
  scene.add(a.scene);
  sweepBar = need(a.scene, "SweepBar");
  sweepBar.userData.home = sweepBar.position.clone();

  humanTpl = need(h.scene, "Human");
  for (const n of [...HUMAN_PARTS, "Body", ...FACES, ...ACCESSORIES]) need(humanTpl, n);
  if (MPFB) {
    const [g, dims] = await Promise.all([loader.loadAsync("assets/human2.glb?v=3"), fetch("assets/human2.json?v=3").then((r) => r.json())]);
    mhTpl = {};
    for (const k of ["M", "F"]) {
      const t = need(g.scene, "Human" + k);
      t.removeFromParent();
      prepareTemplate(t);
      t.traverse((o) => { // hair cards and brows are cut-outs: test alpha instead of sorting
        if (o.isMesh && /^(Hair_|Brow|Lash)/.test(o.material.name)) { o.material.alphaTest = 0.5; o.material.transparent = false; o.material.depthWrite = true; o.material.side = THREE.DoubleSide; }
      });
      mhTpl[k] = t;
    }
    mhDims = dims;
  }

  pinRoot = need(p.scene, "PinBowler");
  pinArmR = need(pinRoot, "PinArmR");
  pinArmL = need(pinRoot, "PinArmL");
  pinRoot.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  scene.add(pinRoot);
  spectatorTpl = need(p.scene, "SpectatorPin");
  spectatorTpl.removeFromParent();

  BALLS.forEach((d, i) => {
    const t = need(b.scene, d.node);
    t.removeFromParent();
    ballTpl[d.id] = t;
    const g = t.clone(true);
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.material = o.material.clone(); o.userData.baseColor = o.material.color.clone(); } });
    g.userData.blood = 0;
    g.visible = false;
    scene.add(g);
    gameBall[d.id] = g;
    const r = t.clone(true);
    r.position.set(-2.9 + i * 1.16, RACK_Y, RACK_Z);
    r.rotation.y = d.id === "eye" ? 0 : Math.PI;
    r.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    scene.add(r);
    rackBall[d.id] = r;
  });

  for (let i = 0; i < 10; i++) slots.push(null);
  buildSpectators();
}

// ------------------------------------------------------------ humans
const rackSpots = (() => {
  const out = [];
  for (let r = 0; r < 4; r++) for (let i = 0; i <= r; i++) out.push([(i - r / 2) * SPACING, HEAD_Z - r * ROW]);
  return out;
})();
const HUMAN_PARTS = ["LegL", "LegR", "ShinL", "ShinR", "FootL", "FootR", "Torso", "ArmL", "ArmR", "ForeL", "ForeR", "Head", "Eyes", "Hips"];
const ropeGeo = new THREE.CylinderGeometry(0.012, 0.012, 1, 5).translate(0, 0.5, 0);
const ropeMat = new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 0.9 });

// a face on a skinned body is a set of shape keys; until they exist, faces are switches that do nothing
function faceSwitches(root) {
  const faces = {};
  for (const n of FACES) {
    const targets = [];
    root.traverse((o) => { if (o.morphTargetDictionary && o.morphTargetDictionary[n] !== undefined) targets.push([o, o.morphTargetDictionary[n]]); });
    let on = false;
    faces[n] = { get visible() { return on; }, set visible(v) { on = v; for (const [o, i] of targets) o.morphTargetInfluences[i] = v ? 1 : 0; } };
  }
  return faces;
}

function createRigHuman(slot, id) {
  const L = id.look;
  const k = L.body || "M";
  const r = makeRigHuman(mhTpl[k]);
  const root = r.root;
  const tint = { Shirt: L.shirt, Pants: L.pants, Skin: L.skin };
  const own = [];
  const cache = {};
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.frustumCulled = false; // skinned bounds are the rest pose; a fallen body would pop out of view
    const n = o.material.name;
    const c = n.startsWith("Hair_") ? L.hair : tint[n];
    if (c !== undefined) {
      if (!cache[n]) { cache[n] = o.material.clone(); cache[n].color.setHex(c); own.push(cache[n]); }
      o.material = cache[n];
    }
    if (/^Hair/.test(o.name)) o.visible = o.name === `${L.hairStyle}_${k}`;
  });
  root.scale.setScalar(L.height);
  root.rotation.y = rand(-0.25, 0.25);
  const holder = new THREE.Group();
  holder.add(root);
  scene.add(holder);
  const rope = new THREE.Mesh(ropeGeo, ropeMat);
  rope.visible = false;
  scene.add(rope);
  const [rx, rz] = rackSpots[slot];
  const x = rx + rand(-0.1, 0.1), z = rz + rand(-0.08, 0.08);
  return {
    slot, id, g: holder, root, parts: r.parts, faces: faceSwitches(root), own, rope, home: [x, z],
    rigged: { rig: r.rig, bones: r.bones, vparts: { ...r.parts } }, dims: mhDims["Human" + k],
    x, z, vx: 0, vz: 0, dx: 0, dz: -1, tip: 0, tipVel: 0, drop: 0, lift: 0,
    state: "stand", fear: 0.1, panicDone: false, lastDone: false, nervousT: 0, voice: null, landed: false,
    seed: rand(0, 100), pitch: id.pitch, pan: x / 3, predX: x, tta: 99,
    dodge: 0, wob: 0, wdx: 0, wdz: 1, broken: [], injuries: [], cut: new Set(), charred: false, survived: id.survived || 0, still: 0, fainted: false,
  };
}

// world position of a body part's joint, for either kind of human
function partPos(h, n, out) {
  return h.rigged ? partWorld(h, n, out) : h.parts[n].getWorldPosition(out);
}

function createHuman(slot, id) {
  if (mhTpl) return createRigHuman(slot, id);
  const root = humanTpl.clone(true);
  const L = id.look;
  const tint = { Shirt: L.shirt, Pants: L.pants, Hair: L.hair, Skin: L.skin, HatColor: L.shirt };
  const own = [];
  const cache = {};
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    const n = o.material.name;
    if (tint[n] !== undefined) {
      if (!cache[n]) { cache[n] = o.material.clone(); cache[n].color.setHex(tint[n]); own.push(cache[n]); }
      o.material = cache[n];
    }
  });
  for (const n of ACCESSORIES) need(root, n).visible = false;
  if (L.hairStyle) need(root, L.hairStyle).visible = true;
  if (L.hat) { need(root, L.hat).visible = true; if (L.hairStyle === "HairMohawk" || L.hairStyle === "HairBun") need(root, L.hairStyle).visible = false; }
  if (L.glasses) need(root, "Glasses").visible = true;
  if (L.beard) need(root, "Beard").visible = true;
  if (L.mustache) need(root, "Mustache").visible = true;
  if (L.tie) need(root, "Tie").visible = true;

  const parts = {};
  for (const n of HUMAN_PARTS) parts[n] = need(root, n);
  root.scale.setScalar(L.height);
  // girth widens the trunk only; the joints just move out with it, so bent limbs never shear
  for (const n of ["Body", "Hips"]) need(root, n).scale.set(L.girth, 1, L.girth);
  for (const n of ["ArmL", "ArmR"]) parts[n].position.x *= 1 + (L.girth - 1) * 0.85;
  for (const n of ["LegL", "LegR"]) parts[n].position.x *= 1 + (L.girth - 1) * 0.5;
  const faces = {};
  for (const n of FACES) faces[n] = need(root, n);

  root.rotation.y = rand(-0.25, 0.25);
  const holder = new THREE.Group();
  holder.add(root);
  scene.add(holder);
  const rope = new THREE.Mesh(ropeGeo, ropeMat);
  rope.visible = false;
  scene.add(rope);
  const [rx, rz] = rackSpots[slot];
  const x = rx + rand(-0.1, 0.1), z = rz + rand(-0.08, 0.08); // nobody stands quite on their mark
  return {
    slot, id, g: holder, root, parts, faces, own, rope, home: [x, z],
    x, z, vx: 0, vz: 0, dx: 0, dz: -1, tip: 0, tipVel: 0, drop: 0, lift: 0,
    state: "stand", fear: 0.1, panicDone: false, lastDone: false, nervousT: 0, voice: null, landed: false,
    seed: rand(0, 100), pitch: id.pitch, pan: x / 3, predX: x, tta: 99,
    dodge: 0, wob: 0, wdx: 0, wdz: 1, broken: [], injuries: [], cut: new Set(), charred: false, survived: id.survived || 0, still: 0, fainted: false,
  };
}

function disposeHuman(h) {
  h.g.removeFromParent();
  h.rope.removeFromParent();
  for (const m of h.own) m.dispose();
}

function placeHuman(h) {
  const L = h.id.look;
  // a skinned body is set down on its real contact points below (restOnFloor), not a fixed lift
  const lay = h.rigged ? 0 : Math.sin(h.tip) * 0.15 * L.girth * L.height;
  h.g.position.set(h.x, h.lift - h.drop + lay, h.z);
  if (h.rigged) applyRig(h);
  if (h.tip > 0.0001) h.g.quaternion.setFromAxisAngle(new THREE.Vector3(h.dz, 0, -h.dx).normalize(), h.tip);
  else if (h.wob > 0) h.g.quaternion.setFromAxisAngle(new THREE.Vector3(h.wdz, 0, -h.wdx).normalize(), Math.sin(G.clock * 13) * 0.32 * h.wob);
  else h.g.quaternion.identity();
  if (h.rigged && h.state !== "stand" && h.tip > 0.05) restOnFloor(h, h.lift - h.drop, smooth(0.9, 1.45, h.tip));
  const showRope = h.lift > 0.15 && h.state === "stand";
  h.rope.visible = showRope;
  if (showRope) {
    const top = h.lift + 1.78 * L.height;
    h.rope.position.set(h.x, top, h.z);
    h.rope.scale.set(1, Math.max(0.1, 8.5 - top), 1);
  }
}

function buildSpectators() {
  for (const s of [-1, 1]) for (let row = 0; row < 3; row++) {
    for (let z = -52; z <= 2; z += rand(3.2, 5.5)) {
      if (Math.random() < 0.18) continue;
      const p = spectatorTpl.clone(true);
      p.position.set(s * (5.0 + row * 1.4) + rand(-0.15, 0.15), 0.5 + row * 1.2, z);
      p.userData.baseY = p.position.y;
      p.userData.home = p.position.clone();
      p.rotation.y = s < 0 ? -Math.PI / 2 : Math.PI / 2;
      p.userData.wob = rand(0, 10);
      scene.add(p);
      spectators.push(p);
    }
  }
}

// ------------------------------------------------------------ game state
const G = {
  mode: "loading", t: 0, clock: 0,
  bx: 0, aim: 0, spin: 0, power: 0, charging: false, chargeT: 0,
  timeScale: 1, slowTarget: 1,
  frame: 0, ball: 0, rolls: [], standingBefore: 10, freshRack: true,
  settleT: 0, pending: null, impact: false, impactT: undefined,
  sel: 0, ballDef: BALLS[0], afterSelect: "aim",
  victims: 0, crowd: null, best: 0,
};
try { G.best = +localStorage.getItem("strikefear.best") || 0; } catch (e) {}
const ball = { x: 0, y: BALL_R, z: 0, vx: 0, vz: 0, hook: 0, state: "held", q: new THREE.Quaternion(), landed: false, trailZ: 0 };
let throwParams = null;
const keys = {};
const humans = () => slots.filter(Boolean);

// ------------------------------------------------------------ scoring
const mk = (n) => (n === 0 ? "-" : String(n));
function frames(rolls) {
  const out = []; let i = 0, cum = 0;
  for (let f = 0; f < 10; f++) {
    const marks = [], r = rolls;
    let score = null;
    if (f < 9) {
      if (r[i] === undefined) { out.push({ marks: ["", ""], total: null }); continue; }
      if (r[i] === 10) {
        marks.push("", "X");
        if (r[i + 1] !== undefined && r[i + 2] !== undefined) score = 10 + r[i + 1] + r[i + 2];
        i += 1;
      } else {
        const a = r[i], b = r[i + 1];
        marks.push(mk(a), b === undefined ? "" : a + b === 10 ? "/" : mk(b));
        if (b !== undefined) score = a + b === 10 ? (r[i + 2] !== undefined ? 10 + r[i + 2] : null) : a + b;
        i += 2;
      }
    } else {
      const [a, b, c] = [r[i], r[i + 1], r[i + 2]];
      marks.push(a === undefined ? "" : a === 10 ? "X" : mk(a));
      if (b === undefined) marks.push("");
      else if (a === 10) marks.push(b === 10 ? "X" : mk(b));
      else marks.push(a + b === 10 ? "/" : mk(b));
      if (c === undefined) marks.push("");
      else if (a === 10 && b !== 10) marks.push(b + c === 10 ? "/" : mk(c));
      else marks.push(c === 10 ? "X" : mk(c));
      if (b !== undefined && (a === 10 || a + b === 10)) { if (c !== undefined) score = a + b + c; }
      else if (b !== undefined) score = a + b;
    }
    if (score !== null && (out.length === 0 || out[out.length - 1].total !== null)) { cum += score; out.push({ marks, total: cum }); }
    else out.push({ marks, total: null });
  }
  return out;
}
function drawScore() {
  const fs = frames(G.rolls);
  let m = "<tr class='marks'>", t = "<tr class='tot'>";
  fs.forEach((f, idx) => {
    const cur = idx === G.frame && G.mode !== "over" ? " cur" : "";
    const cls = idx === 9 ? " f10" : "";
    m += `<td class="${cur}${cls}">${f.marks.join(" ")}</td>`;
    t += `<td class="${cur}${cls}">${f.total ?? ""}</td>`;
  });
  $("score").querySelector("tbody").innerHTML = m + "</tr>" + t + "</tr>";
  $("victims").textContent = `✝ ${G.victims}`;
  return fs;
}

let msgTimer = 0;
function say(text, sub = "", sec = 1.8) {
  $("msg").textContent = text;
  $("sub").textContent = sub;
  $("msg").classList.add("show"); $("sub").classList.add("show");
  msgTimer = sec;
}
function obit(text) {
  const el = document.createElement("div");
  el.className = "obit"; el.textContent = text;
  const box = $("obits");
  box.prepend(el);
  while (box.children.length > 5) box.lastChild.remove();
  setTimeout(() => el.classList.add("fade"), 7000);
  setTimeout(() => el.remove(), 9000);
}

// ------------------------------------------------------------ throw
function startThrow(speed, angle, hook, sweet = false) {
  crackText.n = 0;
  if (G.mode !== "aim") return;
  const err = sweet ? 0.0012 : 0.0035;
  angle += (Math.random() + Math.random() - 1) * err;
  speed *= 1 + rand(-0.04, 0.04);
  hook = hook * rand(0.8, 1.2) + rand(-0.1, 0.1); // warped old boards: every throw drifts a little
  throwParams = { speed: clamp(speed, 8, 28), angle: clamp(angle, -0.07, 0.07), hook: clamp(hook, -3, 3) };
  G.mode = "windup"; G.t = 0;
  G.standingBefore = humans().filter((h) => h.state === "stand").length;
  for (const h of humans()) { h.panicDone = false; h.lastDone = false; h.voice = null; }
  G.impact = false; G.impactT = undefined;
  sfx.musicBox(false); sfx.whispers = false;
  $("hud").classList.add("rolling");
  guide.visible = false;
}

function release() {
  const p = throwParams;
  ball.state = "roll";
  ball.x = G.bx; ball.z = PIN_Z - 1.0; ball.y = 0.62;
  ball.vx = Math.sin(p.angle) * p.speed;
  ball.vz = -Math.cos(p.angle) * p.speed;
  ball.hook = p.hook;
  ball.landed = false; ball.trailZ = ball.z;
  G.mode = "roll"; G.t = 0;
}

// ------------------------------------------------------------ gore
const BONES = {
  Head: ["SKULL", "JAW", "NECK"], Torso: ["RIBS", "SPINE", "PELVIS", "COLLARBONE", "STERNUM"],
  ArmL: ["HUMERUS", "ELBOW", "WRIST"], ArmR: ["HUMERUS", "ELBOW", "WRIST"], LegL: ["FEMUR", "TIBIA", "KNEECAP"], LegR: ["FEMUR", "TIBIA", "KNEECAP"],
};
const wp = new THREE.Vector3();
const crackText = { n: 0, t: 0 }; // bone-crack labels shown this throw

function injure(h, sev, nx, nz) {
  const nBreaks = sev > 4.5 ? Math.min(4, 1 + Math.floor((sev - 4.5) / 2.2)) : 0;
  for (let i = 0; i < nBreaks; i++) {
    const partName = pick(["Head", "Torso", "Torso", "ArmL", "ArmR", "LegL", "LegR"]);
    if (h.cut.has(partName)) continue;
    const bone = pick(BONES[partName]);
    h.injuries.push(bone);
    partPos(h, partName, wp);
    wp.y += 0.2;
    // one label per person, a few per throw, spaced out: the crunch sound carries the rest
    const now = performance.now(), label = i === 0 && crackText.n < 3 && now - crackText.t > 350;
    if (label) { crackText.n++; crackText.t = now; }
    const at = wp.clone();
    setTimeout(() => {
      sfx.crack(clamp(sev / 9, 0.4, 1), h.x / 3);
      if (label) fx.float(at, `CRACK! ${bone}`, "crack");
    }, i * 90);
    fx.bonesBurst(wp, 3 + Math.floor(sev / 3), 2 + sev * 0.3);
    fx.bloodBurst(wp, 5 + Math.floor(sev), 2 + sev * 0.35, new THREE.Vector3(nx, 0.3, nz));
    h.broken.push({ n: partName, x: rand(-2.4, 2.4), z: rand(-1.6, 1.6) });
  }
  // the worst hits take a limb off
  const severChance = sev > 7.5 ? 0.3 + (sev - 7.5) * 0.09 : 0;
  if (Math.random() < severChance) {
    const pool = ["ArmL", "ArmR", "LegL", "LegR", "ArmL", "ArmR", "Head"].filter((n) => !h.cut.has(n));
    const n = pick(pool);
    if (n && h.rigged) {
      const { debris, joint, jointBone } = severLimb(h, n);
      scene.add(debris);
      const stump = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshStandardMaterial({ color: 0x6a0008, roughness: 0.2 }));
      jointBone.add(stump); jointBone.worldToLocal(stump.position.copy(joint));
      stump.scale.setScalar(1 / h.id.look.height);
      fx.detach(debris, new THREE.Vector3(nx * sev * 0.6 + rand(-1, 1), rand(2.5, 5), nz * sev * 0.6 + rand(-1, 1)));
      h.parts[n] = new THREE.Object3D(); // the pose code keeps writing to a stand-in
      h.cut.add(n);
      h.injuries.push(n === "Head" ? "HEAD (gone)" : n.startsWith("Arm") ? "ARM (gone)" : "LEG (gone)");
      sfx.splat(1, h.x / 3);
      if (n === "Head") { if (h.voice) h.voice.cut(); h.voice = null; sfx.gurgle(h.pitch, h.pan); }
      fx.float(joint, n === "Head" ? "DECAPITATED" : "DISMEMBERED", "crack big");
      fx.flash = Math.max(fx.flash, 0.5);
    } else if (n) {
      const part = h.parts[n];
      const parent = part.parent, at = part.position.clone();
      const stump = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), new THREE.MeshStandardMaterial({ color: 0x6a0008, roughness: 0.2 }));
      stump.position.copy(at);
      parent.add(stump);
      fx.detach(part, new THREE.Vector3(nx * sev * 0.6 + rand(-1, 1), rand(2.5, 5), nz * sev * 0.6 + rand(-1, 1)));
      h.parts[n] = new THREE.Object3D(); // the pose code keeps writing to a stand-in
      h.cut.add(n);
      h.injuries.push(n === "Head" ? "HEAD (gone)" : n.startsWith("Arm") ? "ARM (gone)" : "LEG (gone)");
      sfx.splat(1, h.x / 3);
      if (n === "Head") { if (h.voice) h.voice.cut(); h.voice = null; sfx.gurgle(h.pitch, h.pan); }
      part.getWorldPosition(wp);
      fx.float(wp, n === "Head" ? "DECAPITATED" : "DISMEMBERED", "crack big");
      fx.flash = Math.max(fx.flash, 0.5);
    }
  }
  fx.shake = Math.min(1.2, fx.shake + sev * 0.06);
  fx.aberr = Math.min(1, fx.aberr + sev * 0.08);
  fx.flash = Math.max(fx.flash, Math.min(0.32, sev * 0.03));
  // ball gets bloodier
  const gb = gameBall[G.ballDef.id];
  gb.userData.blood = Math.min(1, gb.userData.blood + 0.03 * sev / 4);
  tintBall(gb);
  if (G.ballDef.id === "lava") burn(h);
}

function burn(h) {
  if (h.charred) return;
  h.charred = true;
  for (const m of h.own) m.color.multiplyScalar(0.18);
  fx.scorchMark(h.x, h.z, rand(0.5, 0.8));
  sfx.sizzle(h.pan);
}

function tintBall(g) {
  const b = g.userData.blood;
  const red = new THREE.Color(0.55, 0.06, 0.06);
  g.traverse((o) => { if (o.isMesh && o.userData.baseColor) o.material.color.copy(o.userData.baseColor).lerp(red, b * 0.8); });
}

// ------------------------------------------------------------ physics
const MH = 1.75, E = 0.35;
const TOUGH = { macho: 0.35, monk: 0.3 }; // extra chance to shrug off a weak hit

// a weak hit can just rock someone on their heels
function stagger(h, vx, vz) {
  const s = Math.hypot(vx, vz) || 1;
  h.wdx = vx / s; h.wdz = vz / s; h.wob = 1;
  sfx.thud(0.25, h.pan);
  if (Math.random() < 0.5) sfx.gasp(h.pitch, h.pan);
  bubble(h, pick(["*wobbles*", "STILL STANDING", "*stumbles*"]));
}
function survives(h, impulse) {
  if (impulse > 1.9) return false;
  const base = impulse < 1.2 ? 0.4 : 0.15;
  return Math.random() < base + (TOUGH[h.id.pers.id] || 0);
}

function knock(h, vx, vz, tipVel, cause = "hit") {
  const sp = Math.hypot(vx, vz), cap = 9;
  if (sp > cap) { vx *= cap / sp; vz *= cap / sp; }
  h.vx = vx; h.vz = vz;
  const s = Math.hypot(vx, vz) || 1;
  h.dx = vx / s; h.dz = vz / s;
  if (h.state === "stand") { G.victims++; h.downCause = cause; }
  h.state = "fall";
  h.tipVel = tipVel;
  h.fear = 1;
  sfx.thud(clamp(s / 8, 0.25, 0.9), h.x / 3);
  if (cause !== "faint") {
    if (h.voice && Math.random() < 0.5) h.voice.cut();
    h.voice = sfx.yelp(h.pitch, h.pan);
  }
}

function step(dt) {
  const def = G.ballDef;
  if (ball.state === "roll" || ball.state === "gutter") {
    if (ball.y > BALL_R && ball.state === "roll") {
      ball.y = Math.max(BALL_R, ball.y - 3.5 * dt);
      if (ball.y === BALL_R && !ball.landed) { ball.landed = true; sfx.thud(0.9, 0); fx.shake += 0.15; }
    }
    if (ball.state === "roll" && ball.z < OIL_END && ball.z > LANE_END) ball.vx += ball.hook * smooth(OIL_END, OIL_END - 12, ball.z) * dt;
    if (def.id === "pumpkin" && ball.state === "roll") ball.vx += Math.sin(G.clock * 7) * 0.5 * dt;
    ball.vz *= Math.exp(-0.012 * dt);
    ball.x += ball.vx * dt;
    ball.z += ball.vz * dt;
    const sp = Math.hypot(ball.vx, ball.vz);
    if (sp > 0.01 && def.id !== "eye") {
      const dq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(ball.vz / sp, 0, -ball.vx / sp), (sp * dt) / BALL_R);
      ball.q.premultiply(dq);
    }
    if (ball.state === "roll" && Math.abs(ball.x) > LANE_HALF - 0.05 && ball.z > LANE_END) {
      ball.state = "gutter";
      ball.vx = 0;
      sfx.groan(); G.crowd = { type: "groan", t: 0 };
    }
    if (ball.state === "gutter" && ball.z > LANE_END) {
      ball.x = lerp(ball.x, Math.sign(ball.x) * GUTTER_X, 1 - Math.exp(-dt * 14));
      ball.y = lerp(ball.y, -0.05, 1 - Math.exp(-dt * 12));
    }
    if (ball.z < LANE_END) {
      ball.y = Math.max(-1.0, ball.y - 6 * dt);
      if (ball.z < LANE_END - 3.2) { ball.z = LANE_END - 3.2; ball.vz = 0; ball.vx = 0; }
      if (ball.y <= -0.99) ball.state = "pit";
    }
    if (ball.state === "roll") collideBall();
  }

  for (const h of humans()) {
    if (h.state !== "fall") continue;
    if (def.id === "void" && ball.state === "roll") { // the black hole drags bodies back into its path
      const dx = ball.x - h.x, dz = ball.z - h.z, d = Math.hypot(dx, dz);
      if (d < 3.2 && d > 0.3) { h.vx += (dx / d) * 7 * dt; h.vz += (dz / d) * 7 * dt; }
    }
    h.x += h.vx * dt; h.z += h.vz * dt;
    const lying = h.tip >= Math.PI / 2 - 0.001;
    const fr = Math.exp(-(lying ? 3.5 : 0.9) * dt);
    h.vx *= fr; h.vz *= fr;
    if (!lying) {
      h.tipVel += 9 * Math.sin(h.tip + 0.15) * dt;
      h.tip = Math.min(Math.PI / 2, h.tip + h.tipVel * dt);
      if (h.tip >= Math.PI / 2 - 0.001 && !h.landed) {
        h.landed = true;
        sfx.thud(0.7, h.pan);
        const hx = h.x + h.dx * 0.9, hz = h.z + h.dz * 0.9;
        if (h.injuries.length || Math.random() < 0.5) fx.splat(hx, hz, rand(0.5, 0.9) + h.injuries.length * 0.12, 1);
        if (Math.random() < 0.35 && h.downCause !== "faint") { sfx.crack(0.5, h.pan); h.injuries.push(pick(["NOSE", "TAILBONE", "WRIST", "TEETH"])); }
      }
    }
    if (Math.abs(h.x) > LANE_HALF + 0.15 && h.z > LANE_END) { h.x = lerp(h.x, Math.sign(h.x) * GUTTER_X, 0.2); h.vx = 0; h.drop = Math.min(0.42, h.drop + dt * 3); }
    if (h.z < LANE_END) { h.drop = Math.min(1.35, h.drop + dt * 6); if (h.z < LANE_END - 3) { h.z = LANE_END - 3; h.vz = 0; } }
    if (h.charred && Math.random() < dt * 4) fx.smokePuff(new THREE.Vector3(h.x + h.dx * 0.8, 0.3 - h.drop, h.z + h.dz * 0.8));

    const len = HUMAN_H * h.id.look.height * Math.sin(h.tip);
    const moving = Math.hypot(h.vx, h.vz) > 0.4 || !lying;
    if (!moving || h.drop > 0.3) continue;
    for (const o of humans()) {
      if (o === h || o.state !== "stand" || o.lift > 0.2) continue;
      const ex = h.dx * len, ez = h.dz * len, L2 = ex * ex + ez * ez;
      const t = L2 > 1e-6 ? clamp(((o.x - h.x) * ex + (o.z - h.z) * ez) / L2, 0, 1) : 0;
      const cx = h.x + ex * t, cz = h.z + ez * t;
      const d = Math.hypot(o.x + o.dodge - cx, o.z - cz);
      if (d < HUMAN_R + 0.12) {
        const nx = (o.x - cx) / (d || 1), nz = (o.z - cz) / (d || 1);
        const push = 1.6 + Math.hypot(h.vx, h.vz) * 0.5 + h.tipVel * 0.4;
        const kvx = h.dx * push * 0.7 + nx * push * 0.6 + rand(-0.5, 0.5), kvz = h.dz * push * 0.7 + nz * push * 0.6;
        if (o.wob > 0.3 || h.vx * h.vx + h.vz * h.vz < 0.01 && lying) continue;
        if (survives(o, push * 0.8)) { stagger(o, kvx, kvz); continue; }
        knock(o, kvx, kvz, 1.2 + rand(0, 1.2));
        if (push > 4) injure(o, push * 0.8, nx, nz);
      }
    }
  }
}

function collideBall() {
  const MB = G.ballDef.mass;
  for (const h of humans()) {
    if (h.drop > 0.3 || h.lift > 0.2) continue;
    if (h.state === "stand") {
      const dx = h.x + h.dodge - ball.x, dz = h.z - ball.z, d = Math.hypot(dx, dz);
      if (d < BALL_R + HUMAN_R) {
        const nx = dx / d, nz = dz / d;
        const rel = ball.vx * nx + ball.vz * nz;
        if (rel <= 0) continue;
        if (rel < 2.2 && h.wob < 0.3 && survives(h, rel)) { // barely clipped them
          ball.vx -= nx * rel * 0.4; ball.vz -= nz * rel * 0.4;
          stagger(h, nx, nz); continue;
        }
        ball.vx += rand(-1, 1) * 0.05 * rel; // bodies are lumpy: every hit scatters the ball a little
        const j = ((1 + E) * rel) / (1 / MB + 1 / MH);
        ball.vx -= (j / MB) * nx; ball.vz -= (j / MB) * nz;
        const hv = j / MH;
        h.x = ball.x + nx * (BALL_R + HUMAN_R) - h.dodge; h.x += h.dodge; h.dodge = 0;
        h.z = ball.z + nz * (BALL_R + HUMAN_R);
        knock(h, nx * hv + ball.vx * 0.12, nz * hv + ball.vz * 0.12, 2.5 + hv * 0.15);
        injure(h, hv * 0.55 * (MB / 6), nx, nz);
        if (!G.impact) { G.impact = true; sfx.crash(1); fx.shake += 0.4; }
      }
    } else if (h.state === "fall") {
      const c = HUMAN_H * 0.5 * Math.sin(h.tip);
      const cx = h.x + h.dx * c, cz = h.z + h.dz * c;
      const dx = cx - ball.x, dz = cz - ball.z, d = Math.hypot(dx, dz);
      if (d < BALL_R + 0.3) {
        const nx = dx / d, nz = dz / d;
        const rel = (ball.vx - h.vx) * nx + (ball.vz - h.vz) * nz;
        if (rel <= 0) continue;
        h.vx += nx * rel * 0.9; h.vz += nz * rel * 0.9;
        ball.vx -= nx * rel * 0.12 * 6 / MB; ball.vz -= nz * rel * 0.12 * 6 / MB;
        if (rel > 6) { injure(h, rel * 0.5, nx, nz); sfx.splat(0.6, h.pan); }
      }
    }
  }
}

function predictX(z) {
  if (ball.vz >= -0.3 || ball.z <= z) return null;
  const t = (ball.z - z) / -ball.vz;
  let x = ball.x + ball.vx * t;
  if (ball.state === "roll") {
    const zStart = Math.min(ball.z, OIL_END);
    if (z < zStart) { const tb = (zStart - z) / -ball.vz; x += 0.5 * ball.hook * 0.75 * tb * tb; }
  }
  return { x, t };
}

// ------------------------------------------------------------ human behaviour
// at most two speech bubbles over heads at a time, so the screen stays readable
let bubbleCount = 0;
function bubble(h, text) {
  if (bubbleCount >= 2) return;
  bubbleCount++;
  setTimeout(() => bubbleCount--, 2400);
  partPos(h, "Head", wp);
  wp.y += 0.45;
  fx.float(wp, text, "bubble");
}

function animateHumans(dt, T) {
  let fearMax = 0;
  const live = ball.state === "roll" || ball.state === "gutter";
  for (const h of humans()) {
    const pers = h.id.pers;
    h.pan = clamp(h.x / 3, -1, 1);
    let target = 0.12 + Math.min(0.3, h.survived * 0.12);
    if (G.mode === "windup") target = 0.4;
    h.tta = 99;
    if (h.state === "stand" && h.lift < 0.2 && live) {
      const pr = predictX(h.z);
      if (pr) {
        h.predX = pr.x; h.tta = pr.t;
        const miss = Math.abs(pr.x - h.x);
        let threat = clamp(1 - (miss - 0.7) / 2.6, 0, 1) * clamp(1 - (pr.t - 0.35) / 3.0, 0, 1);
        if (ball.state === "gutter") threat *= 0.35;
        h.threat = threat;
        target = Math.max(target, threat, 0.3);
      }
    }
    if (h.lift > 0.3) target = 0.6;
    if (h.state !== "stand") target = 1;
    h.fear += (target - h.fear) * (1 - Math.exp(-dt * (target > h.fear ? 6 : 1.5)));
    if (G.dbg && G.dbg.fear !== undefined && h.state === "stand") h.fear = G.dbg.fear;
    const f = h.fear;
    if (h.state === "stand") fearMax = Math.max(fearMax, f);
    const away = Math.sign(h.x - h.predX) || (h.slot % 2 ? 1 : -1);
    const reach = pers.id === "dodger" ? 0.34 : pers.id === "monk" || pers.id === "prayer" ? 0.02 : 0.08;
    const dodgeT = h.state === "stand" && h.lift < 0.2 && live ? away * reach * smooth(0.5, 0.9, f) : 0;
    h.dodge += (dodgeT - h.dodge) * (1 - Math.exp(-dt * 5));
    h.wob = Math.max(0, h.wob - dt * 1.2);

    // voices
    if (h.state === "stand") {
      if (!h.panicDone && f > 0.62) {
        h.panicDone = true;
        h.voice = pers.panic(sfx, h);
        bubble(h, pick(pers.lines));
      } else if (f > 0.28 && f < 0.62 && G.clock > h.nervousT && sfx.voices < 4 && Math.random() < dt * 0.8) {
        h.nervousT = G.clock + rand(1.8, 3.5);
        pers.nervous(sfx, h);
      }
      if (pers.last && !h.lastDone && h.tta < 0.75 && (h.threat || 0) > 0.45) {
        h.lastDone = true;
        if (h.voice) h.voice.cut();
        h.voice = pers.last(sfx, h);
      }
      if (pers.faints && !h.fainted && f > 0.85 && h.tta < 1.1 && (h.threat || 0) > 0.5) {
        h.fainted = true;
        knock(h, rand(-0.4, 0.4), -0.9, 0.9, "faint");
        h.injuries.push("fainted");
        bubble(h, "*faints*");
      }
    }

    if (h.state === "stand") {
      poseHuman(h, f, T, { bx: ball.state === "held" ? G.bx : ball.x, bz: ball.state === "held" ? PIN_Z : ball.z, x: h.x, z: h.z });
      h.root.position.x += h.dodge;
      h.parts.Torso.rotation.z -= h.dodge * 0.5; // the lean that carries the body over
    } else {
      const P = h.parts;
      if (h.landed) h.still += dt;
      poseFallen(h, T);
      for (const b of h.broken) { // bones bent the wrong way
        const p = P[b.n];
        if (b.n === "Head") p.rotation.set(b.x * 0.3, Math.PI * 0.75 * Math.sign(b.z || 1), b.z * 0.3);
        else if (b.n === "Torso") p.rotation.set(b.x * 0.25, 0, b.z * 0.4);
        else {
          p.rotation.set(b.x, 0, b.z);
          const lower = P[b.n.replace("Arm", "Fore").replace("Leg", "Shin")]; // and the joint folds backwards
          if (!h.cut.has(b.n)) lower.rotation.x = b.n.startsWith("Arm") ? 1.1 : -1.0;
        }
      }
    }
    const face = faceFor(h, f);
    for (const n of FACES) h.faces[n].visible = n === face;
    for (const e of h.parts.Eyes.children) e.scale.setScalar(1 + (h.id.look.glasses ? 0.12 : 0.3) * f); // each eye widens in place
    placeHuman(h);
  }
  return fearMax;
}

// ------------------------------------------------------------ settle / sweep / rules
function standingCount() { return humans().filter((h) => h.state === "stand").length; }

const QUIPS = {
  strike: ["Ten souls. One ball.", "They felt that.", "Clean sweep.", "The lane is fed.", "Nobody walks home tonight."],
  spare: ["Mopped up.", "No witnesses.", "Tidy.", "Finish what you started."],
  gutter: ["The gutter wants you too.", "They're laughing at you.", "Even the pins are embarrassed.", "Mercy? From YOU?"],
  miss: ["They'll remember this.", "Lucky. For now.", "Was that on purpose?"],
};

function evaluate() {
  const standing = standingCount();
  const k = G.standingBefore - standing;
  G.rolls.push(k);
  const wasFresh = G.freshRack;
  let action = "sweep";
  if (G.frame < 9) {
    if (G.ball === 0) { if (k === 10) { action = "reset"; G.frame++; G.ball = 0; } else G.ball = 1; }
    else { action = "reset"; G.frame++; G.ball = 0; }
  } else {
    const r = G.rolls.slice(-(G.ball + 1));
    if (G.ball === 0) { action = k === 10 ? "reset" : "sweep"; G.ball = 1; }
    else if (G.ball === 1) {
      const a = r[0], b = r[1];
      if (a === 10) { action = b === 10 ? "reset" : "sweep"; G.ball = 2; }
      else if (a + b === 10) { action = "reset"; G.ball = 2; }
      else action = "over";
    } else action = "over";
  }

  const downed = humans().filter((h) => h.state === "fall" && !h.obituary);
  for (const h of downed) {
    h.obituary = true;
    const inj = h.injuries.filter((x) => x !== "fainted");
    const how = h.downCause === "faint" && !inj.length ? "fainted. Counts." : inj.length ? [...new Set(inj)].slice(0, 4).join(", ") : "not a scratch. Yet.";
    obit(`✝ ${h.id.name}, ${h.id.age}, ${h.id.job} — ${how}`);
  }

  if (k === 10 && wasFresh) { say("STRIKE", pick(QUIPS.strike)); sfx.stinger(); sfx.applause(3); G.crowd = { type: "cheer", t: 0 }; }
  else if (standing === 0 && !wasFresh) { say("SPARE", pick(QUIPS.spare)); sfx.stinger(); sfx.applause(2); G.crowd = { type: "cheer", t: 0 }; }
  // only balls thrown at a (nearly) full rack that touched nobody count towards being found out
  if (G.standingBefore >= 7) G.zeroStreak = !G.impact && k === 0 ? (G.zeroStreak || 0) + 1 : 0;
  if (G.zeroStreak >= 3 && !G.exposed) G.eggArmed = true;
  if (k === 0 && G.zeroStreak === 2) say("MISS", "The pins in the stands are starting to wonder about you.", 2.2);
  else if (k === 0) say(ball.state === "gutter" || (ball.state === "pit" && Math.abs(ball.x) > LANE_HALF) ? "GUTTER" : "MISS", pick(ball.state === "gutter" ? QUIPS.gutter : QUIPS.miss), 1.6);
  else {
    const named = downed.find((h) => h.injuries.length);
    say(String(k), named ? `${named.id.name} had a family.` : pick(["Some of them are still twitching.", "The rest are watching.", "Again."]), 1.5);
  }

  drawScore();
  G.freshRack = action === "reset";
  G.pending = action;
  G.mode = "sweep"; G.t = 0; G.didReset = false;
  sfx.machine(action === "sweep" ? 2.6 : 3.4);
}

function updateSweep(dt) {
  const t = G.t, reset = G.pending !== "sweep";
  const bar = sweepBar, home = bar.userData.home;
  const tail = reset ? 4.4 : 3.3;
  // survivors are hauled up by the rope while the bar rakes the deck
  for (const h of humans()) {
    if (h.state !== "stand" || h.fresh) continue;
    if (t < 0.8) h.lift = lerp(0, LIFT_UP, smooth(0, 0.8, t));
    else if (t > 2.4) h.lift = lerp(LIFT_UP, 0, smooth(2.4, 3.2, t));
  }
  let by = home.y, bz = home.z;
  if (t < 0.8) by = lerp(home.y, 0.32, smooth(0, 0.8, t));
  else if (t < 1.8) { by = 0.32; bz = lerp(home.z, LANE_END - 0.6, smooth(0.8, 1.8, t)); }
  else if (t < 2.4) { by = lerp(0.32, home.y, smooth(1.8, 2.4, t)); bz = lerp(LANE_END - 0.6, home.z, smooth(1.8, 2.4, t)); }
  bar.position.set(home.x, by, bz);
  if (t > 0.8 && t < 1.8) {
    for (const h of humans()) {
      if (h.state === "stand" || h.drop >= 1) continue;
      if (h.z < bz + 0.4 && h.z > bz - 2.5) {
        h.z = Math.min(h.z, bz - 0.35);
        if (h.z < LANE_END) { h.drop = Math.min(1.35, h.drop + dt * 6); }
      }
    }
    for (const d of fx.debris) {
      const p = d.o.position;
      if (p.z < bz + 0.4 && p.z > bz - 2.5 && p.y > -0.6) { p.z = Math.min(p.z, bz - 0.3); d.rest = false; d.v.set(0, 0, -0.5); }
    }
  }
  if (t > 1.8) for (const h of humans()) if (h.state !== "stand") { h.state = "gone"; h.g.visible = false; }

  if (reset && t > 2.4 && !G.didReset) {
    G.didReset = true;
    fx.clearDebris();
    const fresh = [], survivors = [];
    for (let i = 0; i < 10; i++) {
      const old = slots[i];
      if (old && old.state === "stand") {
        old.survived++; old.id.survived = old.survived; survivors.push(old);
        old.x = old.home[0]; old.z = old.home[1];
        continue;
      }
      if (old) disposeHuman(old);
      const h = createHuman(i, makeIdentity(slots.filter((o, j) => o && j !== i && o.state === "stand" || (o && o.fresh)).map((o) => o.id.pers.id)));
      h.fresh = true;
      h.lift = 7 + i * 0.25;
      slots[i] = h;
      fresh.push(h);
    }
    G.freshList = fresh;
    // name tags: two at most per reset, a survivor first
    const tagged = survivors.slice(0, 2);
    for (const s of tagged) { partPos(s, "Head", wp); fx.float(wp, `${s.id.name} survived ×${s.survived}`, "tag"); }
    if (fresh.length && tagged.length < 2) setTimeout(() => {
      for (const h of fresh.slice(0, 2 - tagged.length)) { partPos(h, "Head", wp); wp.y += 0.4; fx.float(wp, `${h.id.name} · ${h.id.pers.title}`, "tag"); }
    }, 900);
  }
  if (reset && G.didReset) {
    for (const h of G.freshList) {
      const start = 2.4 + h.slot * 0.08;
      const u = smooth(start, start + 1.4, t);
      h.lift = (7 + h.slot * 0.25) * (1 - u) + Math.sin(u * Math.PI) * 0.15 * (1 - u);
    }
  }
  if (t > tail) {
    for (const h of humans()) { if (h.state === "stand") h.lift = 0; h.fresh = false; }
    if (G.eggArmed) return startEgg();
    if (G.pending === "over") return gameOver();
    toAim();
  }
}

function toAim() {
  G.mode = "aim"; G.t = 0;
  ball.state = "held"; ball.q.identity();
  G.slowTarget = 1;
  $("hud").classList.remove("rolling");
  sfx.musicBox(true); sfx.whispers = true;
  drawScore();
}

function gameOver() {
  G.mode = "over";
  sfx.musicBox(false);
  const total = frames(G.rolls).reduce((a, f) => (f.total ?? a), 0);
  G.newRecord = total > G.best;
  if (total > G.best) { G.best = total; try { localStorage.setItem("strikefear.best", total); } catch (e) {} }
  const record = total >= G.best && total > 0 && G.newRecord;
  const ranks = [[270, "MASSACRE", "They will never sleep again. None of them."], [200, "BLOODBATH", "The lane remembers you."],
    [150, "SLAUGHTER", "The other pins are taking notes."], [100, "CARNAGE", "A solid night's work."],
    [60, "BRUISER", "Some of them got away. In a sense."], [0, "THEY SURVIVED", "They laughed at you. Nervously."]];
  let [, title, verdict] = ranks.find(([s]) => total >= s);
  if (G.exposed) { title = "EXPOSED"; verdict = "You never hit them. The pins know what you are now."; }
  $("endTitle").textContent = title;
  $("final").innerHTML = `${record ? '<span class="rec">NEW RECORD</span><br/>' : ""}Score <b>${total}</b> · Best ${G.best}<br/>Victims tonight: <b>${G.victims}</b><br/><small>${verdict}</small>`;
  $("over").classList.remove("hidden");
}

function newGame() {
  G.exposed = false; G.eggArmed = false; G.zeroStreak = 0;
  for (const s of spectators) { s.position.copy(s.userData.home); s.visible = true; }
  pinRoot.visible = true; pinRoot.scale.setScalar(1);
  rackSpot.color.setHex(0xffd2a0);
  bowlerLight.intensity = 30;
  $("black").classList.remove("on");
  G.frame = 0; G.ball = 0; G.rolls = []; G.freshRack = true; G.victims = 0;
  fx.clearAll();
  resetPool();
  for (let i = 0; i < 10; i++) { if (slots[i]) disposeHuman(slots[i]); slots[i] = createHuman(i, makeIdentity()); }
  for (const id of Object.keys(gameBall)) { gameBall[id].userData.blood = 0; tintBall(gameBall[id]); }
  $("obits").innerHTML = "";
  $("over").classList.add("hidden");
  toAim();
}

// ------------------------------------------------------------ easter egg: three misses in a row and the pins figure you out
let you = null;
function startEgg() {
  G.eggArmed = false; G.exposed = true;
  G.mode = "egg"; G.t = 0; G.eggStage = 0;
  $("hud").classList.add("rolling");
  sfx.musicBox(false); sfx.whispers = true;
  sfx.stinger(); sfx.groan();
  rackSpot.color.setHex(0xff2010);
  const px = pinRoot.position.x;
  spectators.forEach((s, i) => {
    const a = (i / spectators.length) * Math.PI * 2, r = 2.6 + (i % 3) * 1.3;
    s.userData.target = new THREE.Vector3(px + Math.cos(a) * r * 1.2, 0, PIN_Z + Math.sin(a) * r * 0.9 + 0.5);
    s.userData.target.x = clamp(s.userData.target.x, -8.5, 8.5);
    s.userData.start = s.position.clone();
    s.userData.delay = rand(0, 0.8);
  });
  G.eggCam = { p: new THREE.Vector3(px + 3.2, 3.2, PIN_Z - 7), l: new THREE.Vector3(px, 2.0, PIN_Z), fov: 50, k: 2 };
  say("...", "The pins have noticed something.", 2.4);
}

function updateEgg(real, dt, T) {
  const t = G.t, px = pinRoot.position.x;
  // 1. every pin in the stands turns to stare at you
  if (t < 2.6) {
    for (const s of spectators) {
      let d = Math.atan2(-(px - s.position.x), -(PIN_Z - s.position.z)) - s.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      s.rotation.y += d * (1 - Math.exp(-real * 3));
      s.rotation.z = Math.sin(T * 20 + s.userData.wob) * 0.04 * smooth(1.5, 2.6, t);
    }
    if (G.eggStage === 0 && t > 1.2) { G.eggStage = 1; say("WAIT.", "You never hit them. Not once.", 2.4); sfx.groan(); }
  }
  // 2. they climb down and close in
  if (t >= 2.6 && t < 6.4) {
    if (G.eggStage === 1) { G.eggStage = 2; say("YOU'RE NOT ONE OF US", "", 2.4); sfx.applause(1.2); }
    for (const s of spectators) {
      const u = smooth(2.6 + s.userData.delay, 5.2 + s.userData.delay, t);
      s.position.lerpVectors(s.userData.start, s.userData.target, u);
      s.position.y = lerp(s.userData.start.y, 0, u) + Math.abs(Math.sin(T * 9 + s.userData.wob)) * 0.45 * (u > 0 && u < 1 ? 1 : 0.15);
      s.rotation.y = Math.atan2(-(px - s.position.x), -(PIN_Z - s.position.z));
    }
    pinRoot.rotation.z = Math.sin(T * 25) * 0.04 * smooth(4, 5.5, t); // you start to shake
    G.eggCam.p.set(px + 5, 4.5, PIN_Z - 6.5); G.eggCam.l.set(px, 1.5, PIN_Z);
  }
  // 3. the shell cracks: there is a person inside
  if (t >= 5.6 && G.eggStage === 2) {
    G.eggStage = 3;
    pinRoot.updateMatrixWorld(true);
    for (let i = 0; i < 4; i++) fx.bonesBurst(new THREE.Vector3(px, 0.6 + i * 0.7, PIN_Z), 14, 5);
    sfx.crack(1, 0); setTimeout(() => sfx.crack(1, 0), 120); sfx.splat(0.7, 0);
    fx.flash = 0.6; fx.shake = 1;
    pinRoot.visible = false;
    const id = makeIdentity(); id.name = "YOU"; id.pers = { ...id.pers, idle: "FaceScream", panicFace: "FaceScream" };
    you = createHuman(0, id);
    you.x = px; you.z = PIN_Z; you.lift = 0;
    you.voice = sfx.scream(you.pitch, 0, { dur: 3, shape: "warble", vol: 0.6 });
    say("THERE'S A HUMAN INSIDE", "", 2.2);
  }
  if (you) {
    const lift = t > 7 ? (t - 7) * 3.2 : 0; // they haul you up into the dark
    you.lift = lift; you.fear = 1;
    poseHuman(you, 1, T, { bx: px, bz: PIN_Z - 5, x: you.x, z: you.z });
    for (const n of FACES) you.faces[n].visible = n === "FaceScream";
    placeHuman(you);
    if (t > 5.4) { G.eggCam.p.set(px + 1.2, 6.2 + lift * 0.5, PIN_Z - 3.2); G.eggCam.l.set(px, 1.0 + lift, PIN_Z); G.eggCam.fov = 55; G.eggCam.k = 4; }
  }
  // 4. you wake up at the end of the lane, as the head pin
  if (t >= 8.6 && G.eggStage === 3) {
    G.eggStage = 4;
    if (you) { if (you.voice) you.voice.cut(); disposeHuman(you); you = null; }
    fx.flash = 1;
    const head = slots[0];
    head.state = "gone"; head.g.visible = false;
    for (const s of spectators) { s.visible = Math.random() < 0.35; } // a few stay to watch
    pinRoot.visible = true; pinRoot.rotation.set(0, 0, 0);
    G.eggCam = { p: new THREE.Vector3(head.x, 1.55, head.z + 0.1), l: new THREE.Vector3(px + 1.2, 1.6, PIN_Z), fov: 9, k: 20, snap: true };
    bowlerLight.intensity = 90;
    say("NOW YOU'RE THE PIN", "", 2.6);
    rackSpot.color.setHex(0xffd2a0);
    ball.state = "held";
  }
  if (G.eggStage >= 4) {
    // one of them bowls your old shell's ball at you
    const u = (t - 10) / 0.75;
    pinArmR.rotation.x = t < 10 ? Math.sin(T * 1.3) * 0.04 : u < 0.45 ? lerp(0, -1.35, smooth(0, 0.45, u)) : lerp(-1.35, 1.0, smooth(0.45, 0.85, u));
    if (ball.state === "held") {
      pinRoot.updateMatrixWorld(true);
      ballMesh.position.copy(pinArmR.localToWorld(tmpP.set(0.71, -0.66, 0)));
      if (t > 10.62) {
        ball.state = "roll"; ball.x = 0.15; ball.z = PIN_Z - 1; ball.y = 0.62; ball.vx = 0; ball.vz = -15; ball.hook = 0;
        ball.landed = false;
      }
    } else {
      ballMesh.position.set(ball.x, ball.y, ball.z);
      ballMesh.quaternion.copy(ball.q);
      sfx.roll(Math.abs(ball.vz), false, G.ballDef.id);
      sfx.heartbeat(clamp(1 - (ball.z - HEAD_Z) / 50, 0.3, 1));
      const near = smooth(HEAD_Z + 14, HEAD_Z + 2, ball.z);
      G.slowTarget = 1 - near * 0.75;
      G.eggWob = 0.5 + near * 1.5;
      G.eggCam.l.set(ball.x * 0.5, 0.6 + (1 - near) * 0.7, ball.z);
      G.eggCam.fov = lerp(14, 70, smooth(PIN_Z - 10, HEAD_Z + 2, ball.z));
      if (near > 0.2 && G.eggStage === 4) { G.eggStage = 5; slots.forEach((h) => h.state === "stand" && (h.fear = 1)); sfx.scream(420, 0, { dur: 2.5, shape: "rise", vol: 0.7 }); }
      if (ball.z < HEAD_Z + 0.9 && G.eggStage === 5) {
        G.eggStage = 6; G.eggEnd = t;
        sfx.crack(1, 0); sfx.splat(1, 0); sfx.crash(1);
        fx.flash = 1; fx.shake = 1.5;
        $("black").classList.add("on");
        sfx.roll(0, false, "");
      }
    }
  }
  if (G.eggStage === 6 && t - G.eggEnd > 2.2) { G.eggStage = 7; G.slowTarget = 1; gameOver(); }
}

// ------------------------------------------------------------ ball select
function setBall(def) {
  G.ballDef = def;
  for (const d of BALLS) { gameBall[d.id].visible = d.id === def.id; rackBall[d.id].visible = d.id !== def.id || G.mode === "select"; }
  ballMesh = gameBall[def.id];
  $("ballBtn").textContent = `◉ ${def.name}`;
  const c = def.trail || def.glow || 0xff3018;
  ballLight.color.setHex(c);
  ballLight.intensity = def.glow ? 14 : def.trail ? 10 : 6;
}
function openSelect(after) {
  G.afterSelect = after; G.mode = "select"; G.t = 0;
  G.sel = BALLS.indexOf(G.ballDef);
  for (const d of BALLS) { rackBall[d.id].visible = true; gameBall[d.id].visible = false; }
  $("select").classList.remove("hidden");
  $("hud").classList.add("hidden");
  sfx.musicBox(true);
  drawSelect();
}
function drawSelect() {
  const d = BALLS[G.sel];
  const bar = (v) => `<span class="bar"><i style="width:${Math.round(clamp(v, 0, 1) * 100)}%"></i></span>`;
  $("selName").textContent = d.name;
  $("selInfo").innerHTML = `<div>${d.lb} lb</div>
    <div>Weight ${bar((d.mass - 4) / 5)}</div><div>Hook ${bar(d.hook / 1.6)}</div><div>Speed ${bar((d.speed - 0.85) / 0.3)}</div>
    <p>${d.desc}</p>`;
}
function chooseBall() {
  $("select").classList.add("hidden");
  $("hud").classList.remove("hidden");
  G.mode = "aim";
  setBall(BALLS[G.sel]);
  if (G.afterSelect === "new") newGame(); else toAim();
}

// ------------------------------------------------------------ input
const guide = new THREE.Points(
  new THREE.BufferGeometry().setFromPoints(Array.from({ length: 34 }, () => new THREE.Vector3())),
  new THREE.PointsMaterial({ color: 0xff3a1a, size: 0.22, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
);
guide.visible = false;
scene.add(guide);

function updateGuide() {
  const pos = guide.geometry.attributes.position;
  const speed = 17 * G.ballDef.speed, hook = G.spin * 0.6 * G.ballDef.hook;
  let x = G.bx, z = PIN_Z - 1, vx = Math.sin(G.aim) * speed, vz = -Math.cos(G.aim) * speed;
  const dt = 0.01;
  let i = 0, next = z - 0.2;
  while (i < pos.count) {
    if (z <= next) { pos.setXYZ(i++, x, 0.06, z); next -= 1.05; }
    if (z > -36 && Math.abs(x) < LANE_HALF) {
      if (z < OIL_END) vx += hook * smooth(OIL_END, OIL_END - 12, z) * dt;
      x += vx * dt; z += vz * dt;
    } else { pos.setXYZ(i++, x, -5, z); }
  }
  pos.needsUpdate = true;
  guide.visible = true;
}

function releasePower() {
  if (!G.charging) return;
  G.charging = false;
  const p = G.power, d = G.ballDef;
  let angle = G.aim;
  pinRoot.getWorldPosition(wp); wp.y = 3.6; wp.x += HAND_OFFSET;
  if (p > 0.72 && p < 0.88) fx.float(wp, "PERFECT", "tag");
  else if (p >= 0.94) { angle += rand(-0.014, 0.014); fx.float(wp, "WILD", "crack"); }
  else if (p < 0.3) fx.float(wp, "weak...", "tag");
  const bonus = p > 0.72 && p < 0.88 ? 1.06 : 1;
  startThrow((10 + 14 * p) * d.speed * bonus, angle, G.spin * 0.6 * d.hook, bonus > 1);
  $("powerFill").style.height = "0%";
}

let drag = null;
canvas.addEventListener("pointerdown", (e) => {
  if (G.mode !== "aim") return;
  canvas.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, aim: G.aim };
});
canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  G.aim = clamp(drag.aim + (e.clientX - drag.x) * 0.00016, -0.06, 0.06);
});
const endDrag = () => { drag = null; };
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);

window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (k === " " && !keys[" "] && G.mode === "aim") { G.charging = true; G.chargeT = 0; }
  keys[k] = true;
  if (G.mode === "select") {
    if (k === "arrowleft" || k === "a") { G.sel = (G.sel + BALLS.length - 1) % BALLS.length; drawSelect(); }
    if (k === "arrowright" || k === "d") { G.sel = (G.sel + 1) % BALLS.length; drawSelect(); }
    if (k === "enter" || k === " ") chooseBall();
  } else if (G.mode === "aim") {
    if (k === "z") setSpin(G.spin - 1);
    if (k === "x" || k === "c") setSpin(G.spin + 1);
  }
});
window.addEventListener("keyup", (e) => { const k = e.key.toLowerCase(); keys[k] = false; if (k === " ") releasePower(); });

function holdBtn(id, k) {
  const b = $(id);
  b.addEventListener("pointerdown", (e) => { e.preventDefault(); keys[k] = true; });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, () => { keys[k] = false; });
}
holdBtn("left", "arrowleft"); holdBtn("right", "arrowright");
function setSpin(v) { G.spin = clamp(v, -4, 4); $("spinVal").textContent = G.spin > 0 ? `${G.spin}⟳` : G.spin < 0 ? `${-G.spin}⟲` : "0"; }
$("spinL").addEventListener("click", () => setSpin(G.spin - 1));
$("spinR").addEventListener("click", () => setSpin(G.spin + 1));
const hold = $("hold");
hold.addEventListener("pointerdown", (e) => { e.preventDefault(); if (G.mode === "aim") { G.charging = true; G.chargeT = 0; hold.setPointerCapture(e.pointerId); } });
hold.addEventListener("pointerup", releasePower);
hold.addEventListener("pointercancel", () => { G.charging = false; });
$("ballBtn").addEventListener("click", () => { if (G.mode === "aim") openSelect("aim"); });
$("selPrev").addEventListener("click", () => { G.sel = (G.sel + BALLS.length - 1) % BALLS.length; drawSelect(); });
$("selNext").addEventListener("click", () => { G.sel = (G.sel + 1) % BALLS.length; drawSelect(); });
$("selGo").addEventListener("click", chooseBall);
$("mute").addEventListener("click", () => { sfx.setMuted(!sfx.muted); $("mute").textContent = sfx.muted ? "🔇" : "🔊"; });
$("start").addEventListener("click", () => {
  sfx.init();
  $("title").classList.add("hidden");
  openSelect("new");
});
$("again").addEventListener("click", () => { sfx.init(); $("over").classList.add("hidden"); openSelect("new"); });

// debug / test hooks
window.__throw = (x, speed, angle = 0, hook = 0) => {
  if (G.mode !== "aim") return false;
  G.bx = clamp(x, -BX_MAX, BX_MAX);
  startThrow(speed, angle, hook);
  return true;
};
// close-up of the rack: __look({ fear: 0..1, pers: "prayer" | ["monk", ...], slot, dist }) or __look(null) to leave
window.__look = (o) => {
  G.dbg = o; sick.enabled = !o; dbgLight.visible = !!o;
  if (o && o.pers) humans().forEach((h, i) => {
    const id = Array.isArray(o.pers) ? o.pers[i % o.pers.length] : o.pers;
    h.id.pers = PERSONALITIES.find((q) => q.id === id) || h.id.pers; h.lastDone = !!o.last;
  });
};
window.__humans = () => humans();
window.__egg = () => { if (G.mode === "aim") { startEgg(); return true; } return false; };
window.__ball = (id) => { const d = BALLS.find((b) => b.id === id); if (d) setBall(d); return !!d; };
window.__start = (id = "marble") => { sfx.init(); $("title").classList.add("hidden"); G.mode = "select"; G.afterSelect = "new"; G.sel = BALLS.findIndex((b) => b.id === id); chooseBall(); };
window.__state = () => ({
  mode: G.mode, frame: G.frame, ball: G.ball, rolls: [...G.rolls], ballDef: G.ballDef.id,
  standing: standingCount(), ballState: ball.state, ballY: +ball.y.toFixed(2), ballZ: +ball.z.toFixed(2),
  fearMax: +Math.max(...humans().filter((h) => h.state === "stand").map((h) => h.fear), 0).toFixed(2),
  voices: sfx.voices, level: +sfx.level().toFixed(4), impact: G.impact, victims: G.victims,
  debris: fx.debris.length, decals: fx.decalList.length,
  people: humans().map((h) => `${h.id.name}:${h.id.pers.id}:${h.state}`),
  total: frames(G.rolls).reduce((a, f) => (f.total ?? a), 0),
});

// ------------------------------------------------------------ camera
const camPos = new THREE.Vector3(0, 4, 12), camLook = new THREE.Vector3(0, 1, -50);
const tmpP = new THREE.Vector3(), tmpL = new THREE.Vector3();
let camFov = 30;

function updateCamera(dt, T) {
  let fov = 30, k = 4;
  const portrait = camera.aspect < 0.8;
  if (G.mode === "egg" && G.eggCam) {
    tmpP.copy(G.eggCam.p); tmpL.copy(G.eggCam.l); fov = G.eggCam.fov; k = G.eggCam.k || 3;
    if (G.eggCam.snap) { camPos.copy(tmpP); camLook.copy(tmpL); camFov = fov; G.eggCam.snap = false; }
  } else if (G.mode === "title" || G.mode === "loading") {
    const a = Math.sin(T * 0.25) * 0.55;
    const px = pinRoot ? pinRoot.position.x : -1.2;
    tmpP.set(px + Math.sin(a) * 6.5, 2.6 + Math.sin(T * 0.4) * 0.3, PIN_Z - Math.cos(a) * 6.5);
    tmpL.set(px, 2.3, PIN_Z);
    fov = portrait ? 55 : 38; k = 2;
  } else if (G.mode === "select") {
    const sx = -2.9 + G.sel * 1.16;
    tmpP.set(sx * 0.7, 2.4, RACK_Z - (portrait ? 4.6 : 3.6));
    tmpL.set(sx, 1.6, RACK_Z);
    fov = portrait ? 55 : 40; k = 4;
  } else if (G.mode === "aim" || G.mode === "windup") {
    tmpP.set(G.bx - 0.2, 4.6, PIN_Z + 7.5);
    tmpL.set(G.bx * 0.5, 0, -24);
    fov = portrait ? 50 : 44;
  } else if (G.mode === "roll") {
    const near = smooth(HEAD_Z + 22, HEAD_Z + 6, ball.z);
    if (ball.z > HEAD_Z + 1.5 && ball.state !== "pit") {
      tmpP.set(ball.x * 0.7 + near * 1.8, lerp(2.0, 1.25, near), ball.z + lerp(7, 4.5, near));
      tmpL.set(ball.x * 0.5, 0.7, ball.z - lerp(14, 8, near));
      fov = lerp(45, 52, near) + (portrait ? 18 : 0); k = 6;
    } else {
      tmpP.set(2.6, 2.1, HEAD_Z + 6.5);
      tmpL.set(0, 0.6, HEAD_Z - 2.2);
      fov = portrait ? 62 : 42; k = 3;
    }
  } else {
    const sw = G.mode === "sweep";
    tmpP.set(sw ? 0 : 2.6, sw ? 2.6 : 2.1, HEAD_Z + (sw ? 9 : 6.5));
    tmpL.set(0, sw ? 1.6 : 1.0, HEAD_Z - 2.2);
    fov = portrait ? 64 : 44; k = 2;
  }
  if (G.dbg) {
    const h = slots[G.dbg.slot ?? 0], d = G.dbg.dist ?? 4.2, ang = G.dbg.ang ?? 0.5;
    const cx = G.dbg.slot === undefined ? 0 : h.x, cz = G.dbg.slot === undefined ? HEAD_Z - 1.7 : h.z;
    tmpP.set(cx + Math.sin(ang) * d, G.dbg.camY ?? 1.5, cz + Math.cos(ang) * d); tmpL.set(cx, G.dbg.lookY ?? 0.9, cz); fov = G.dbg.fov ?? 40; k = 50;
  }
  const a = 1 - Math.exp(-dt * k);
  camPos.lerp(tmpP, a); camLook.lerp(tmpL, a);
  camFov = lerp(camFov, fov, a);
  camera.position.copy(camPos);
  if (fx.shake > 0) camera.position.add(new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(fx.shake * 0.12));
  camera.lookAt(camLook);
  camera.fov = camFov; camera.updateProjectionMatrix();
}

// ------------------------------------------------------------ bowler animation
function updateBowler(dt, T) {
  if (!pinRoot) return;
  const px = (G.mode === "title" || G.mode === "loading" ? 0 : G.bx) - HAND_OFFSET;
  pinRoot.position.x = lerp(pinRoot.position.x, px, 1 - Math.exp(-dt * 10));
  pinRoot.position.z = PIN_Z;
  let arm = 0, lean = 0, hop = 0;
  if (G.mode === "windup") {
    const u = G.t / 0.75;
    arm = u < 0.45 ? lerp(0, -1.35, smooth(0, 0.45, u)) : lerp(-1.35, 1.0, smooth(0.45, 0.85, u));
    lean = -0.18 * smooth(0.3, 0.85, u);
    hop = Math.sin(clamp(u, 0, 1) * Math.PI) * 0.15;
  } else if (G.mode === "roll" && G.t < 0.6) {
    arm = lerp(1.0, 0, smooth(0, 0.6, G.t));
    lean = lerp(-0.18, 0, smooth(0, 0.6, G.t));
  } else if (G.charging) {
    arm = -G.power * 1.2; // winding back as power builds
    lean = Math.sin(T * 30) * 0.01 * G.power;
  } else {
    arm = Math.sin(T * 1.3) * 0.04;
    lean = Math.sin(T * 0.9) * 0.02;
  }
  pinArmR.rotation.x = arm;
  pinArmL.rotation.x = -arm * 0.4;
  pinArmL.rotation.z = -0.1;
  pinRoot.rotation.x = lean;
  pinRoot.position.y = hop;
  pinRoot.rotation.z = Math.sin(T * 0.7) * 0.03;
  if (!ballMesh) return;
  if (ball.state === "held") {
    pinRoot.updateMatrixWorld(true);
    ballMesh.position.copy(pinArmR.localToWorld(tmpP.set(0.71, -0.66, 0)));
    ballMesh.quaternion.identity();
  } else {
    ballMesh.position.set(ball.x, ball.y, ball.z);
    if (G.ballDef.id === "eye") { // it never rolls: it slides, staring
      const yaw = Math.atan2(-ball.vx, -ball.vz);
      ballMesh.quaternion.setFromEuler(new THREE.Euler(Math.sin(G.clock * 9) * 0.06, yaw, Math.sin(G.clock * 7) * 0.05));
    } else ballMesh.quaternion.copy(ball.q);
  }
}

// ------------------------------------------------------------ lights, crowd, ball fx
let flick = 0;
function updateWorld(dt, T, fearMax) {
  if (flick <= 0 && Math.random() < dt * (0.15 + fearMax * 1.5)) flick = rand(0.15, 0.6);
  let k = 1;
  if (flick > 0) { flick -= dt; k = Math.random() < 0.5 ? rand(0.05, 0.3) : 1; sfx.buzz(k < 1); if (flick <= 0) sfx.buzz(false); }
  rackSpot.intensity = 420 * k;
  for (const [i, l] of redLights.entries()) l.intensity = 26 * (0.7 + 0.3 * Math.sin(T * 1.7 + i * 2)) * (0.6 + 0.4 * k);
  ballLight.position.set(ballMesh.position.x, ballMesh.position.y + 1.2, ballMesh.position.z);
  faceLight.intensity = G.mode === "title" ? 40 : 0;
  if (pinRoot) faceLight.position.set(pinRoot.position.x, 3.2, PIN_Z - 2.5);

  // select rack presentation
  selSpot.intensity = G.mode === "select" ? 160 : 0;
  BALLS.forEach((d, i) => {
    const r = rackBall[d.id];
    const on = G.mode === "select" && i === G.sel;
    r.position.y = lerp(r.position.y, on ? RACK_Y + 0.55 + Math.sin(T * 2) * 0.05 : RACK_Y, 1 - Math.exp(-dt * 8));
    if (on) { r.rotation.y += dt * 0.9; selSpot.target.position.copy(r.position); }
  });

  // ball trails, glow and blood smears
  const def = G.ballDef;
  if (ball.state === "roll" || ball.state === "gutter") {
    if (def.trail) fx.embers(ballMesh.position, def.trail, 2);
    if (def.id === "lava" && Math.random() < dt * 8) fx.smokePuff(ballMesh.position, 1);
    const blood = gameBall[def.id].userData.blood;
    if (blood > 0.12 && ball.state === "roll" && ball.trailZ - ball.z > 0.7) { ball.trailZ = ball.z; fx.splat(ball.x + rand(-0.08, 0.08), ball.z, 0.08 + blood * 0.1); }
  }
  if (def.glow) ballLight.intensity = 12 + Math.sin(T * 13) * 3 + Math.random() * 2;

  // spectators watch the ball, cheer a strike, groan at a gutter
  const mood = G.crowd;
  if (mood) { mood.t += dt; if (mood.t > 3) G.crowd = null; }
  if (G.mode !== "egg") for (const s of spectators) {
    const dx = ballMesh.position.x - s.position.x, dz = ballMesh.position.z - s.position.z;
    let d = Math.atan2(-dx, -dz) - s.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    s.rotation.y += d * (1 - Math.exp(-dt * 1.5));
    let y = s.userData.baseY, rz = Math.sin(T * 0.8 + s.userData.wob) * 0.03;
    if (mood && mood.type === "cheer") y += Math.abs(Math.sin(T * 12 + s.userData.wob)) * 0.35 * (1 - mood.t / 3);
    if (mood && mood.type === "groan") rz += Math.sin(T * 6 + s.userData.wob) * 0.12 * (1 - mood.t / 3);
    s.position.y = y; s.rotation.z = rz;
  }
}

// ------------------------------------------------------------ main loop
let last = performance.now(), T = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.05, (now - last) / 1000);
  last = now;
  T += real; G.t += real; G.clock += real;

  if (G.mode === "roll") {
    const close = ball.state === "roll" && ball.z < HEAD_Z + 9 && ball.z > HEAD_Z - 1 && !G.impact;
    G.slowTarget = close ? 0.3 : 1;
    if (G.impact) { if (G.impactT === undefined) G.impactT = G.t; G.slowTarget = G.t - G.impactT < 0.7 ? 0.3 : 1; }
  } else if (G.mode !== "egg") G.slowTarget = 1;
  G.timeScale = lerp(G.timeScale, G.slowTarget, 1 - Math.exp(-real * 6));
  const dt = real * G.timeScale;

  if (G.mode === "aim") {
    const dir = (keys["arrowright"] || keys["d"] ? 1 : 0) - (keys["arrowleft"] || keys["a"] ? 1 : 0);
    G.bx = clamp(G.bx + dir * real * 2.2, -BX_MAX, BX_MAX);
    const ad = (keys["e"] ? 1 : 0) - (keys["q"] ? 1 : 0);
    G.aim = clamp(G.aim + ad * real * 0.04, -0.06, 0.06);
    if (G.charging) {
      G.chargeT += real;
      const u = (G.chargeT * 0.8) % 2;
      G.power = u < 1 ? u : 2 - u;
      $("powerFill").style.height = `${Math.round(G.power * 100)}%`;
    }
    updateGuide();
    // idle chatter while you line up
    if (Math.random() < real * 0.3 && sfx.voices < 3) {
      const h = pick(humans().filter((x) => x.state === "stand"));
      if (h) h.id.pers.nervous(sfx, h);
    }
  }
  if (G.mode === "windup" && G.t >= 0.62) release();

  if (slots.length && slots[0]) {
    const n = Math.max(1, Math.ceil(dt / (1 / 240)));
    for (let i = 0; i < n; i++) step(dt / n);
  }

  if (G.mode === "roll") {
    sfx.roll(Math.hypot(ball.vx, ball.vz) * (ball.y > -0.5 ? 1 : 0), ball.state === "gutter", G.ballDef.id);
    const passed = ball.z < HEAD_Z - 4 || ball.state === "pit";
    const stopped = Math.hypot(ball.vx, ball.vz) < 0.3;
    if (passed || stopped) G.settleT += dt; else G.settleT = 0;
    const calm = humans().every((h) => h.state !== "fall" || (h.tip > 1.5 && Math.hypot(h.vx, h.vz) < 0.4) || h.drop > 0.3);
    if ((G.settleT > 1.6 && calm) || G.settleT > 3.8) { G.settleT = 0; sfx.roll(0, false, ""); evaluate(); }
  }
  if (G.mode === "sweep") updateSweep(real);

  const fearMax = slots[0] ? animateHumans(dt, T) : 0;
  if (G.mode === "roll" && !G.impact) sfx.heartbeat(fearMax);
  else if (G.mode === "windup") sfx.heartbeat(0.3);

  if (G.mode === "egg") updateEgg(real, dt, T); else updateBowler(real, T);
  if (ballMesh) updateWorld(real, T, fearMax);
  fx.update(dt, ball);
  updateCamera(real, T);

  if (msgTimer > 0) { msgTimer -= real; if (msgTimer <= 0) { $("msg").classList.remove("show"); $("sub").classList.remove("show"); } }

  sick.uniforms.time.value = T;
  sick.uniforms.flash.value = fx.flash;
  sick.uniforms.aberr.value = 0.0015 + fx.aberr * 0.012 + (G.mode === "roll" ? fearMax * 0.002 : 0);
  sick.uniforms.wobble.value = (G.mode === "egg" ? G.eggWob || 0.3 : G.mode === "roll" && !G.impact ? fearMax * 0.8 : 0) + fx.flash;
  composer.render();
}

// ------------------------------------------------------------ boot
$("start").disabled = true;
requestAnimationFrame(frame);
loadAll()
  .then(() => {
    G.mode = "title";
    for (let i = 0; i < 10; i++) slots[i] = createHuman(i, makeIdentity());
    setBall(BALLS[0]);
    $("start").disabled = false;
    $("loading").textContent = "";
  })
  .catch((e) => {
    console.error(e);
    $("loading").textContent = "Failed to load: " + e.message;
  });
