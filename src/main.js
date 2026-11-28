import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Sfx } from "./audio.js";

// ------------------------------------------------------------ world constants (metres)
const LANE_HALF = 2.4;
const GUTTER_X = 2.71;
const LANE_END = -59.5;          // deck ends, pit begins
const HEAD_Z = -54;              // head human
const ROW = 1.13, SPACING = 1.3;
const BALL_R = 0.5, HUMAN_R = 0.3, HUMAN_H = 1.7;
const OIL_END = -18;             // hook starts biting past here
const PIN_Z = 2.6;               // bowler stands here
const HAND_OFFSET = 1.2;         // ball sits this far right of the bowler's centre
const BX_MAX = LANE_HALF - BALL_R - 0.05;

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);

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

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

// ------------------------------------------------------------ assets
const sfx = new Sfx();
const loader = new GLTFLoader();
const load = (n) => loader.loadAsync(`assets/${n}.glb`);

let humanTpl, pinRoot, pinArmR, pinArmL, ballMesh, sweepBar, spectatorTpl;
const humans = [];
const spectators = [];

const SHIRTS = [0x7a1c1c, 0x2c4a6e, 0x3d5e3a, 0xb08a3c, 0x5b3a6e, 0xd0c8b8, 0x24343c, 0x8a4a2a, 0x6e6e6e, 0x1e1e2a];
const HAIRS = [0x1a120c, 0x3a2414, 0x6b4a2a, 0xa88a50, 0x2a2a2a, 0x701c10, 0x0c0c0c];
const SKINS = [0xc99a7a, 0xb07c5a, 0x8a5a3c, 0xe0b898, 0x5e3c28, 0xd4a888];

function need(root, name) {
  const o = root.getObjectByName(name);
  if (!o) throw new Error(`asset is missing node "${name}"`);
  return o;
}

async function loadAll() {
  const [h, p, b, a] = await Promise.all(["human", "pin", "ball", "alley"].map(load));

  // alley
  a.scene.traverse((o) => {
    if (o.isMesh) {
      o.receiveShadow = true;
      const m = o.material;
      if (m && m.map) { m.map.anisotropy = renderer.capabilities.getMaxAnisotropy(); m.roughness = 0.22; }
    }
  });
  scene.add(a.scene);
  sweepBar = need(a.scene, "SweepBar");
  sweepBar.userData.home = sweepBar.position.clone();

  // human template
  humanTpl = need(h.scene, "Human");
  for (const n of ["LegL", "LegR", "Torso", "ArmL", "ArmR", "Head", "Eyes", "FaceCalm", "FaceScream", "HairShort", "HairLong"]) need(humanTpl, n);

  // bowler pin
  pinRoot = need(p.scene, "PinBowler");
  pinArmR = need(pinRoot, "PinArmR");
  pinArmL = need(pinRoot, "PinArmL");
  pinRoot.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  scene.add(pinRoot);
  spectatorTpl = need(p.scene, "SpectatorPin");
  spectatorTpl.removeFromParent();

  // ball
  ballMesh = need(b.scene, "Ball");
  ballMesh.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  scene.add(ballMesh);

  buildHumans();
  buildSpectators();
}

// ------------------------------------------------------------ humans
function rackSpot10() {
  const out = [];
  for (let r = 0; r < 4; r++) for (let i = 0; i <= r; i++) out.push([(i - r / 2) * SPACING, HEAD_Z - r * ROW]);
  return out;
}

function buildHumans() {
  rackSpot10().forEach(([x, z], i) => {
    const root = humanTpl.clone(true);
    const shirt = new THREE.Color(SHIRTS[i % SHIRTS.length]);
    const hair = new THREE.Color(HAIRS[(i * 3) % HAIRS.length]);
    const skin = new THREE.Color(SKINS[(i * 5) % SKINS.length]);
    const cache = {};
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      const n = o.material.name;
      if (n === "Shirt" || n === "Hair" || n === "Skin") {
        if (!cache[n]) {
          cache[n] = o.material.clone();
          cache[n].color.copy(n === "Shirt" ? shirt : n === "Hair" ? hair : skin);
        }
        o.material = cache[n];
      }
    });
    const longHair = Math.random() < 0.45;
    need(root, "HairShort").visible = !longHair;
    need(root, "HairLong").visible = longHair;
    root.rotation.y = rand(-0.25, 0.25);
    const holder = new THREE.Group();
    holder.add(root);
    scene.add(holder);
    const parts = {};
    for (const n of ["LegL", "LegR", "Torso", "ArmL", "ArmR", "Head", "Eyes", "FaceCalm", "FaceScream"]) parts[n] = need(root, n);
    humans.push({
      i, g: holder, root, parts, home: [x, z],
      x, z, vx: 0, vz: 0, dx: 0, dz: -1, tip: 0, tipVel: 0, drop: 0, lift: 0,
      state: "stand", fear: 0.1, screamed: false, whimpered: 0, voice: null, landed: false,
      seed: rand(0, 100),
      pitch: longHair ? rand(560, 760) : rand(330, 470),
      vowel: Math.random() < 0.6 ? "a" : "e",
      predX: x,
    });
  });
}

function placeHuman(h) {
  h.g.position.set(h.x, h.lift - h.drop, h.z);
  if (h.tip > 0.0001) {
    const ax = new THREE.Vector3(h.dz, 0, -h.dx).normalize();
    h.g.quaternion.setFromAxisAngle(ax, h.tip);
  } else h.g.quaternion.identity();
}

function resetRack() {
  for (const h of humans) {
    [h.x, h.z] = h.home;
    h.vx = h.vz = 0; h.tip = 0; h.tipVel = 0; h.drop = 0;
    h.state = "stand"; h.landed = false; h.g.visible = true;
    h.lift = 7 + h.i * 0.25;
    h.screamed = false; h.voice = null;
    placeHuman(h);
  }
}

function buildSpectators() {
  for (const s of [-1, 1]) for (let row = 0; row < 3; row++) {
    for (let z = -52; z <= 2; z += rand(3.2, 5.5)) {
      if (Math.random() < 0.18) continue;
      const p = spectatorTpl.clone(true);
      p.position.set(s * (5.0 + row * 1.4) + rand(-0.15, 0.15), 0.5 + row * 1.2, z);
      p.rotation.y = s < 0 ? -Math.PI / 2 : Math.PI / 2;
      p.userData.wob = rand(0, 10);
      scene.add(p);
      spectators.push(p);
    }
  }
}

// ------------------------------------------------------------ game state
const G = {
  mode: "loading",      // loading | title | aim | windup | roll | settle | sweep | over
  bx: 0,
  t: 0,                 // mode timer (real seconds)
  timeScale: 1, slowTarget: 1,
  frame: 0, ball: 0, rolls: [], standingBefore: 10,
  freshRack: true,
  settleT: 0,
  pending: null,        // what to do after settle: 'sweep' | 'reset' | 'over'
  impact: false,
};
const ball = { x: 0, y: BALL_R, z: 0, vx: 0, vz: 0, hook: 0, state: "held", q: new THREE.Quaternion(), landed: false };
let throwParams = null;
const keys = {};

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
  const tb = $("score").querySelector("tbody");
  let m = "<tr class='marks'>", t = "<tr class='tot'>";
  fs.forEach((f, idx) => {
    const cur = idx === G.frame && G.mode !== "over" ? " cur" : "";
    const cls = idx === 9 ? " f10" : "";
    m += `<td class="${cur}${cls}">${f.marks.join(" ")}</td>`;
    t += `<td class="${cur}${cls}">${f.total ?? ""}</td>`;
  });
  tb.innerHTML = m + "</tr>" + t + "</tr>";
  return fs;
}

let msgTimer = 0;
function say(text, sec = 1.6) {
  const el = $("msg");
  el.textContent = text;
  el.classList.add("show");
  msgTimer = sec;
}

// ------------------------------------------------------------ throw
function startThrow(speed, angle, hook) {
  if (G.mode !== "aim") return;
  throwParams = { speed: clamp(speed, 9, 26), angle: clamp(angle, -0.06, 0.06), hook: clamp(hook, -2.4, 2.4) };
  G.mode = "windup"; G.t = 0;
  G.standingBefore = humans.filter((h) => h.state === "stand").length;
  for (const h of humans) { h.screamed = false; h.whimpered = 0; h.voice = null; }
  G.impact = false;
  $("hint").style.opacity = 0;
  hideGuide();
}

function release() {
  const p = throwParams;
  ball.state = "roll";
  ball.x = G.bx; ball.z = PIN_Z - 1.0; ball.y = 0.62;
  ball.vx = Math.sin(p.angle) * p.speed;
  ball.vz = -Math.cos(p.angle) * p.speed;
  ball.hook = p.hook;
  ball.landed = false;
  G.mode = "roll"; G.t = 0;
}

// ------------------------------------------------------------ physics
const MB = 7, MH = 1.4, E = 0.35;

function knock(h, vx, vz, tipVel) {
  const sp = Math.hypot(vx, vz);
  const cap = 9;
  if (sp > cap) { vx *= cap / sp; vz *= cap / sp; }
  h.vx = vx; h.vz = vz;
  const s = Math.hypot(vx, vz) || 1;
  h.dx = vx / s; h.dz = vz / s;
  h.state = "fall";
  h.tipVel = tipVel;
  h.fear = 1;
  sfx.thud(clamp(s / 8, 0.25, 0.9), h.x / 3);
  if (!h.voice) {
    h.voice = sfx.scream({ pitch: h.pitch * 1.15, pan: h.x / 3, vowel: "e", dur: 1.0, vol: 0.45 });
    h.screamed = true;
  }
}

function step(dt) {
  // ball
  if (ball.state === "roll" || ball.state === "gutter") {
    if (ball.y > BALL_R && ball.state === "roll") {
      ball.y = Math.max(BALL_R, ball.y - 3.5 * dt);
      if (ball.y === BALL_R && !ball.landed) { ball.landed = true; sfx.thud(0.9, 0); }
    }
    if (ball.state === "roll" && ball.z < OIL_END && ball.z > LANE_END) {
      const bite = smooth(OIL_END, OIL_END - 12, ball.z);
      ball.vx += ball.hook * bite * dt;
    }
    ball.vz *= Math.exp(-0.012 * dt);
    ball.x += ball.vx * dt;
    ball.z += ball.vz * dt;
    const sp = Math.hypot(ball.vx, ball.vz);
    if (sp > 0.01) {
      const ax = new THREE.Vector3(ball.vz / sp, 0, -ball.vx / sp);
      const dq = new THREE.Quaternion().setFromAxisAngle(ax, (sp * dt) / BALL_R);
      ball.q.premultiply(dq);
    }
    if (ball.state === "roll" && Math.abs(ball.x) > LANE_HALF - 0.05 && ball.z > LANE_END) {
      ball.state = "gutter";
      ball.x = Math.sign(ball.x) * GUTTER_X;
      ball.vx = 0;
    }
    if (ball.state === "gutter") ball.y = lerp(ball.y, 0.12, 1 - Math.exp(-dt * 12));
    if (ball.z < LANE_END) {
      ball.y -= 6 * dt;
      if (ball.z < LANE_END - 3.2) { ball.z = LANE_END - 3.2; ball.vz = 0; ball.vx = 0; }
      if (ball.y < -1.2) { ball.state = "pit"; }
    }
    if (ball.state === "roll") collideBall();
  }

  // humans
  for (const h of humans) {
    if (h.state !== "fall") continue;
    h.x += h.vx * dt; h.z += h.vz * dt;
    const lying = h.tip >= Math.PI / 2 - 0.001;
    const fr = Math.exp(-(lying ? 3.5 : 0.9) * dt);
    h.vx *= fr; h.vz *= fr;
    if (!lying) {
      h.tipVel += 9 * Math.sin(h.tip + 0.15) * dt;
      h.tip = Math.min(Math.PI / 2, h.tip + h.tipVel * dt);
      if (h.tip >= Math.PI / 2 - 0.001 && !h.landed) {
        h.landed = true;
        sfx.thud(0.7, h.x / 3);
        if (h.voice && Math.random() < 0.5) { h.voice.cut(); }
      }
    }
    // off the deck
    if (Math.abs(h.x) > LANE_HALF + 0.15 && h.z > LANE_END) {
      h.x = Math.sign(h.x) * GUTTER_X; h.vx = 0; h.drop = Math.min(0.35, h.drop + dt * 3);
    }
    if (h.z < LANE_END) { h.drop = Math.min(2.5, h.drop + dt * 6); if (h.z < LANE_END - 3) { h.z = LANE_END - 3; h.vz = 0; } }

    // falling body sweeping into standing neighbours
    const len = HUMAN_H * Math.sin(h.tip);
    const moving = Math.hypot(h.vx, h.vz) > 0.4 || !lying;
    if (!moving || h.drop > 0.3) continue;
    for (const o of humans) {
      if (o === h || o.state !== "stand" || o.lift > 0.2) continue;
      // closest point on the body segment
      const ex = h.dx * len, ez = h.dz * len;
      const L2 = ex * ex + ez * ez;
      let t = L2 > 1e-6 ? ((o.x - h.x) * ex + (o.z - h.z) * ez) / L2 : 0;
      t = clamp(t, 0, 1);
      const cx = h.x + ex * t, cz = h.z + ez * t;
      const d = Math.hypot(o.x - cx, o.z - cz);
      if (d < HUMAN_R + 0.2) {
        const nx = (o.x - cx) / (d || 1), nz = (o.z - cz) / (d || 1);
        const push = 1.6 + Math.hypot(h.vx, h.vz) * 0.5 + h.tipVel * 0.4;
        knock(o, h.dx * push * 0.7 + nx * push * 0.6 + rand(-0.3, 0.3), h.dz * push * 0.7 + nz * push * 0.6, 1.2 + rand(0, 1.2));
      }
    }
  }
}

function collideBall() {
  for (const h of humans) {
    if (h.drop > 0.3 || h.lift > 0.2) continue;
    if (h.state === "stand") {
      const dx = h.x - ball.x, dz = h.z - ball.z, d = Math.hypot(dx, dz);
      if (d < BALL_R + HUMAN_R) {
        const nx = dx / d, nz = dz / d;
        const rel = ball.vx * nx + ball.vz * nz;
        if (rel <= 0) continue;
        const j = ((1 + E) * rel) / (1 / MB + 1 / MH);
        ball.vx -= (j / MB) * nx; ball.vz -= (j / MB) * nz;
        const hv = j / MH;
        h.x = ball.x + nx * (BALL_R + HUMAN_R);
        h.z = ball.z + nz * (BALL_R + HUMAN_R);
        knock(h, nx * hv + ball.vx * 0.12, nz * hv + ball.vz * 0.12, 2.5 + hv * 0.15);
        if (!G.impact) { G.impact = true; sfx.crash(1); }
      }
    } else if (h.state === "fall") {
      // shove bodies already going down
      const c = HUMAN_H * 0.5 * Math.sin(h.tip);
      const cx = h.x + h.dx * c, cz = h.z + h.dz * c;
      const dx = cx - ball.x, dz = cz - ball.z, d = Math.hypot(dx, dz);
      if (d < BALL_R + 0.3) {
        const nx = dx / d, nz = dz / d;
        const rel = (ball.vx - h.vx) * nx + (ball.vz - h.vz) * nz;
        if (rel <= 0) continue;
        h.vx += nx * rel * 0.9; h.vz += nz * rel * 0.9;
        ball.vx -= nx * rel * 0.12; ball.vz -= nz * rel * 0.12;
      }
    }
  }
}

// predicted lateral position of the ball when it reaches z
function predictX(z) {
  if (ball.vz >= -0.3 || ball.z <= z) return null;
  const t = (ball.z - z) / -ball.vz;
  let x = ball.x + ball.vx * t;
  if (ball.state === "roll") {
    const zStart = Math.min(ball.z, OIL_END);
    if (z < zStart) {
      const tb = (zStart - z) / -ball.vz;
      x += 0.5 * ball.hook * 0.75 * tb * tb;
    }
  }
  return { x, t };
}

// ------------------------------------------------------------ human animation
function animateHumans(dt, T) {
  let fearMax = 0;
  for (const h of humans) {
    const P = h.parts;
    // threat assessment
    let target = 0.1;
    if (G.mode === "windup") target = 0.35;
    if (h.state === "stand" && h.lift < 0.2 && (ball.state === "roll" || ball.state === "gutter")) {
      const pr = predictX(h.z);
      if (pr) {
        h.predX = pr.x;
        const miss = Math.abs(pr.x - h.x);
        let threat = clamp(1 - (miss - 0.7) / 2.6, 0, 1) * clamp(1 - (pr.t - 0.35) / 3.0, 0, 1);
        if (ball.state === "gutter") threat *= 0.35;
        target = Math.max(target, threat, 0.25);
      }
    }
    if (h.lift > 0.3) target = 0.6;
    if (h.state !== "stand") target = 1;
    h.fear += (target - h.fear) * (1 - Math.exp(-dt * (target > h.fear ? 6 : 1.5)));
    const f = h.fear;
    if (h.state === "stand") fearMax = Math.max(fearMax, f);

    // voices
    if (h.state === "stand" && !h.screamed && f > 0.62) {
      h.screamed = true;
      h.voice = sfx.scream({ pitch: h.pitch, pan: h.x / 3, vowel: h.vowel, dur: rand(1.7, 2.6), delay: rand(0, 0.18), vol: 0.5 });
    } else if (h.state === "stand" && f > 0.28 && f < 0.62 && G.t > h.whimpered && sfx.voices < 3 && Math.random() < dt * 0.9) {
      h.whimpered = G.t + rand(1.2, 2.5);
      sfx.whimper({ pitch: h.pitch, pan: h.x / 3 });
    }

    const panic = smooth(0.55, 0.9, f);
    const cower = smooth(0.25, 0.55, f) * (1 - panic);
    const s = h.seed;
    const amp = 0.002 + 0.03 * f;
    h.root.position.x = Math.sin(T * 47 + s) * amp;
    h.root.position.z = Math.cos(T * 53 + s) * amp * 0.6;

    if (h.state === "stand") {
      const away = Math.sign(h.x - h.predX) || (h.i % 2 ? 1 : -1);
      P.Torso.rotation.z = -away * 0.22 * panic;
      P.Torso.rotation.x = -0.22 * panic - 0.12 * cower;
      const look = clamp(Math.atan2(ball.x - h.x, ball.z - h.z), -0.9, 0.9);
      P.Head.rotation.y = look * 0.5 + Math.sin(T * 19 + s) * 0.18 * panic;
      P.Head.rotation.x = -0.15 * cower + 0.1 * panic;
      const flail = Math.sin(T * 17 + s) * 0.35 * panic;
      P.ArmL.rotation.z = 0.08 + 0.3 * cower + 2.55 * panic + flail;
      P.ArmR.rotation.z = -(0.08 + 0.3 * cower + 2.55 * panic - flail);
      P.ArmL.rotation.x = -1.9 * cower - 0.35 * panic;
      P.ArmR.rotation.x = -1.9 * cower - 0.35 * panic;
      // they try to run but their feet are fixed to the deck
      const run = Math.sin(T * 15 + s) * 0.55 * panic;
      const dangle = h.lift > 0.2 ? Math.sin(T * 9 + s) * 0.5 : 0;
      P.LegL.rotation.x = run + dangle;
      P.LegR.rotation.x = -run - dangle;
      P.LegL.rotation.z = 0.05 * f * Math.sin(T * 30 + s);
      P.LegR.rotation.z = -P.LegL.rotation.z;
    } else {
      P.ArmL.rotation.z = 2.2 + Math.sin(T * 21 + s) * 0.7;
      P.ArmR.rotation.z = -2.2 - Math.sin(T * 23 + s) * 0.7;
      P.ArmL.rotation.x = Math.sin(T * 13 + s) * 0.6;
      P.ArmR.rotation.x = Math.cos(T * 11 + s) * 0.6;
      P.LegL.rotation.x = Math.sin(T * 12 + s) * 0.4;
      P.LegR.rotation.x = -Math.sin(T * 12 + s) * 0.4;
      P.Head.rotation.y = Math.sin(T * 8 + s) * 0.3;
      if (h.landed) { // twitch, then go still
        const k = Math.max(0, 1 - (h.tip >= 1.56 ? (h.still = (h.still || 0) + dt) : 0) / 1.2);
        for (const n of ["ArmL", "ArmR", "LegL", "LegR"]) P[n].rotation.x *= k;
      }
    }
    const scream = f > 0.55 || h.state !== "stand";
    P.FaceScream.visible = scream;
    P.FaceCalm.visible = !scream;
    P.Eyes.scale.setScalar(1 + 0.45 * f);
    placeHuman(h);
  }
  return fearMax;
}

// ------------------------------------------------------------ settle / sweep / rules
function standingCount() { return humans.filter((h) => h.state === "stand").length; }

function evaluate() {
  const standing = standingCount();
  const k = G.standingBefore - standing;
  G.rolls.push(k);
  const wasFresh = G.freshRack;
  let action = "sweep";

  if (G.frame < 9) {
    if (G.ball === 0) {
      if (k === 10) { action = "reset"; G.frame++; G.ball = 0; }
      else { G.ball = 1; }
    } else { action = "reset"; G.frame++; G.ball = 0; }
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

  if (k === 10 && wasFresh) { say("STRIKE"); sfx.stinger(); }
  else if (standing === 0 && !wasFresh) { say("SPARE"); sfx.stinger(); }
  else if (k === 0) say(ball.state === "gutter" || ball.state === "pit" && Math.abs(ball.x) > LANE_HALF ? "GUTTER" : "MISS", 1.2);
  else say(String(k), 1.1);

  drawScore();
  G.freshRack = action === "reset";
  G.pending = action;
  G.mode = "sweep"; G.t = 0;
  sfx.machine(action === "reset" ? 3.2 : 2.6);
}

function updateSweep(dt) {
  const t = G.t, reset = G.pending === "reset" || G.pending === "over";
  const bar = sweepBar, home = bar.userData.home;
  const tail = reset ? 4.4 : 3.2;
  // standing survivors get hauled up out of the way (not on a full reset)
  for (const h of humans) {
    if (h.state === "stand" && !reset) {
      if (t < 0.8) h.lift = lerp(0, 2.6, smooth(0, 0.8, t));
      else if (t > 2.4) h.lift = lerp(2.6, 0, smooth(2.4, 3.1, t));
    }
  }
  // the bar drops, rakes everything left on the deck into the pit, and goes back up
  let by = home.y, bz = home.z;
  if (t < 0.8) by = lerp(home.y, 0.32, smooth(0, 0.8, t));
  else if (t < 1.8) { by = 0.32; bz = lerp(home.z, LANE_END - 0.6, smooth(0.8, 1.8, t)); }
  else if (t < 2.4) { by = lerp(0.32, home.y, smooth(1.8, 2.4, t)); bz = lerp(LANE_END - 0.6, home.z, smooth(1.8, 2.4, t)); }
  bar.position.set(home.x, by, bz);
  if (t > 0.8 && t < 1.8) {
    for (const h of humans) {
      if (h.lift > 0.5) continue;
      if (h.state === "stand" && !reset) continue;
      if (h.z < bz + 0.4 && h.z > bz - 2.5 && h.drop < 1) {
        if (h.state === "stand") { h.state = "fall"; h.dx = 0; h.dz = -1; h.tipVel = 3; h.tip = Math.max(h.tip, 0.01); }
        h.z = Math.min(h.z, bz - 0.35);
        if (Math.abs(h.x) > LANE_HALF) h.drop = Math.max(h.drop, 0.35);
      }
    }
  }
  if (reset && t > 2.4) {
    if (!G.didReset) { G.didReset = true; resetRack(); }
    for (const h of humans) {
      const start = 2.4 + h.i * 0.07;
      const u = smooth(start, start + 1.3, t);
      h.lift = (7 + h.i * 0.25) * (1 - u) + Math.sin(u * Math.PI) * 0.2 * (1 - u);
    }
  }
  if (!reset && t > 1.8) for (const h of humans) if (h.state !== "stand") { h.state = "gone"; h.g.visible = false; }
  if (t > tail) {
    G.didReset = false;
    for (const h of humans) if (h.state === "stand") h.lift = 0;
    if (G.pending === "over") return gameOver();
    toAim();
  }
}

function toAim() {
  G.mode = "aim"; G.t = 0;
  ball.state = "held"; ball.q.identity();
  G.slowTarget = 1;
  $("hint").style.opacity = 1;
  drawScore();
}

function gameOver() {
  G.mode = "over";
  const fs = frames(G.rolls);
  const total = fs[9].total ?? 0;
  const verdict = total >= 200 ? "They will never sleep again." : total >= 120 ? "The lane remembers you." : total >= 60 ? "Some of them got away. In a sense." : "They laughed at you. Nervously.";
  $("final").innerHTML = `Score <b>${total}</b><br/><small>${verdict}</small>`;
  $("over").classList.remove("hidden");
}

function newGame() {
  G.frame = 0; G.ball = 0; G.rolls = []; G.freshRack = true;
  resetRack();
  for (const h of humans) h.lift = 0;
  $("over").classList.add("hidden");
  toAim();
}

// ------------------------------------------------------------ input
const guide = new THREE.Line(
  new THREE.BufferGeometry().setFromPoints(Array.from({ length: 60 }, () => new THREE.Vector3())),
  new THREE.LineDashedMaterial({ color: 0xff3020, dashSize: 0.6, gapSize: 0.5, transparent: true, opacity: 0.55 })
);
guide.visible = false;
scene.add(guide);

function showGuide(speed, angle, hook) {
  const pos = guide.geometry.attributes.position;
  let x = G.bx, z = PIN_Z - 1, vx = Math.sin(angle) * speed, vz = -Math.cos(angle) * speed;
  const dt = 0.06;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, x, 0.03, z);
    if (z > LANE_END && Math.abs(x) < LANE_HALF) {
      if (z < OIL_END) vx += hook * smooth(OIL_END, OIL_END - 12, z) * dt;
      x += vx * dt; z += vz * dt;
    }
  }
  pos.needsUpdate = true;
  guide.computeLineDistances();
  guide.visible = true;
}
function hideGuide() { guide.visible = false; }

let drag = null;
function gesture(points) {
  const a = points[0], b = points[points.length - 1];
  const dy = a.y - b.y, dx = b.x - a.x;
  const dur = Math.max(0.06, (b.t - a.t) / 1000);
  const vn = dy / dur / window.innerHeight;
  const speed = 9 + vn * 5.5;
  const angle = Math.atan2(dx, Math.max(dy, 1)) * 0.12;
  // hook from the bend between the first 65% and the last 35% of the stroke
  const k = Math.floor(points.length * 0.65);
  const m = points[Math.min(k, points.length - 1)];
  const a1 = Math.atan2(m.x - a.x, Math.max(a.y - m.y, 1));
  const a2 = Math.atan2(b.x - m.x, Math.max(m.y - b.y, 1));
  const hook = (a2 - a1) * 2.8;
  return { dy, speed, angle, hook };
}

canvas.addEventListener("pointerdown", (e) => {
  if (G.mode !== "aim") return;
  canvas.setPointerCapture(e.pointerId);
  drag = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
});
canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  drag.push({ x: e.clientX, y: e.clientY, t: performance.now() });
  if (drag.length > 3) {
    const g = gesture(drag);
    if (g.dy > 20) showGuide(clamp(g.speed, 9, 26), clamp(g.angle, -0.06, 0.06), clamp(g.hook, -2.4, 2.4));
  }
});
canvas.addEventListener("pointerup", (e) => {
  if (!drag) return;
  drag.push({ x: e.clientX, y: e.clientY, t: performance.now() });
  const g = gesture(drag);
  drag = null;
  if (g.dy < 50) { hideGuide(); return; }
  startThrow(g.speed, g.angle, g.hook);
});
canvas.addEventListener("pointercancel", () => { drag = null; hideGuide(); });

window.addEventListener("keydown", (e) => { keys[e.key.toLowerCase()] = true; });
window.addEventListener("keyup", (e) => { keys[e.key.toLowerCase()] = false; });
for (const [id, k] of [["left", "arrowleft"], ["right", "arrowright"]]) {
  const b = $(id);
  b.addEventListener("pointerdown", (e) => { e.stopPropagation(); keys[k] = true; });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, () => { keys[k] = false; });
}
$("mute").addEventListener("click", () => { sfx.setMuted(!sfx.muted); $("mute").textContent = sfx.muted ? "🔇" : "🔊"; });

$("start").addEventListener("click", () => {
  sfx.init();
  $("title").classList.add("hidden");
  $("hud").classList.remove("hidden");
  newGame();
});
$("again").addEventListener("click", () => { sfx.init(); newGame(); });

// debug / test hooks
window.__throw = (x, speed, angle = 0, hook = 0) => {
  if (G.mode !== "aim") return false;
  G.bx = clamp(x, -BX_MAX, BX_MAX);
  startThrow(speed, angle, hook);
  return true;
};
window.__state = () => ({
  mode: G.mode, frame: G.frame, ball: G.ball, rolls: [...G.rolls],
  standing: standingCount(), ballState: ball.state, ballZ: +ball.z.toFixed(2),
  fearMax: +Math.max(...humans.filter((h) => h.state === "stand").map((h) => h.fear), 0).toFixed(2),
  screaming: humans.filter((h) => h.screamed).length, voices: sfx.voices, level: +sfx.level().toFixed(4), impact: G.impact,
  total: frames(G.rolls).reduce((a, f) => (f.total ?? a), 0),
});

// ------------------------------------------------------------ camera
const camPos = new THREE.Vector3(0, 4, 12), camLook = new THREE.Vector3(0, 1, -50);
const tmpP = new THREE.Vector3(), tmpL = new THREE.Vector3();
let camFov = 30;

function updateCamera(dt, T) {
  let fov = 30, k = 4;
  const portrait = camera.aspect < 0.8;
  if (G.mode === "title" || G.mode === "loading") {
    const a = Math.sin(T * 0.25) * 0.55;
    const px = pinRoot ? pinRoot.position.x : -1.2;
    tmpP.set(px + Math.sin(a) * 6.5, 2.6 + Math.sin(T * 0.4) * 0.3, PIN_Z - Math.cos(a) * 6.5);
    tmpL.set(px, 2.3, PIN_Z);
    fov = portrait ? 55 : 38; k = 2;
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
  } else if (G.mode === "settle" || G.mode === "sweep" || G.mode === "over") {
    tmpP.set(G.mode === "sweep" ? 0 : 2.6, G.mode === "sweep" ? 3.6 : 2.1, HEAD_Z + (G.mode === "sweep" ? 9 : 6.5));
    tmpL.set(0, 1.0, HEAD_Z - 2.2);
    fov = portrait ? 62 : 42; k = 2;
  }
  const a = 1 - Math.exp(-dt * k);
  camPos.lerp(tmpP, a); camLook.lerp(tmpL, a);
  camFov = lerp(camFov, fov, a);
  camera.position.copy(camPos);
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
  } else {
    arm = Math.sin(T * 1.3) * 0.04;
    lean = Math.sin(T * 0.9) * 0.02;
  }
  pinArmR.rotation.x = arm;
  pinArmL.rotation.x = -arm * 0.4;
  pinArmL.rotation.z = -0.1;
  pinRoot.rotation.x = lean;
  pinRoot.position.y = hop;
  // creepy idle head tilt
  pinRoot.rotation.z = Math.sin(T * 0.7) * 0.03;

  if (ball.state === "held") {
    pinRoot.updateMatrixWorld(true);
    const p = pinArmR.localToWorld(tmpP.set(0.71, -0.66, 0));
    ballMesh.position.copy(p);
    ballMesh.quaternion.identity();
  } else {
    ballMesh.position.set(ball.x, ball.y, ball.z);
    ballMesh.quaternion.copy(ball.q);
  }
}

// ------------------------------------------------------------ lights
let flick = 0;
function updateLights(dt, T, fearMax) {
  if (flick <= 0 && Math.random() < dt * (0.15 + fearMax * 1.5)) flick = rand(0.15, 0.6);
  let k = 1;
  if (flick > 0) {
    flick -= dt;
    k = Math.random() < 0.5 ? rand(0.05, 0.3) : 1;
    sfx.buzz(k < 1);
    if (flick <= 0) sfx.buzz(false);
  }
  rackSpot.intensity = 420 * k;
  for (const [i, l] of redLights.entries()) l.intensity = 26 * (0.7 + 0.3 * Math.sin(T * 1.7 + i * 2)) * (0.6 + 0.4 * k);
  ballLight.position.set(ballMesh.position.x, ballMesh.position.y + 1.2, ballMesh.position.z);
  faceLight.intensity = G.mode === "title" ? 40 : 0;
  if (pinRoot) faceLight.position.set(pinRoot.position.x, 3.2, PIN_Z - 2.5);
  for (const s of spectators) {
    const dx = ballMesh.position.x - s.position.x, dz = ballMesh.position.z - s.position.z;
    const want = Math.atan2(-dx, -dz);
    let d = want - s.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    s.rotation.y += d * (1 - Math.exp(-dt * 1.5));
    s.rotation.z = Math.sin(T * 0.8 + s.userData.wob) * 0.03;
  }
}

// ------------------------------------------------------------ main loop
let last = performance.now(), T = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.05, (now - last) / 1000);
  last = now;
  T += real;
  G.t += real;

  // slow motion as the ball reaches them
  if (G.mode === "roll") {
    const close = ball.state === "roll" && ball.z < HEAD_Z + 9 && ball.z > HEAD_Z - 1 && !G.impact;
    G.slowTarget = close ? 0.3 : 1;
    if (G.impact) G.slowTarget = G.t - (G.impactT ?? G.t) < 0.6 ? 0.35 : 1;
    if (G.impact && G.impactT === undefined) G.impactT = G.t;
  } else { G.slowTarget = 1; G.impactT = undefined; }
  G.timeScale = lerp(G.timeScale, G.slowTarget, 1 - Math.exp(-real * 6));
  const dt = real * G.timeScale;

  if (G.mode === "aim") {
    const dir = (keys["arrowright"] || keys["d"] ? 1 : 0) - (keys["arrowleft"] || keys["a"] ? 1 : 0);
    G.bx = clamp(G.bx + dir * real * 2.2, -BX_MAX, BX_MAX);
    if (!drag && !guide.visible) {}
    if ((keys[" "] || keys["enter"]) && !G.spaceHeld) { G.spaceHeld = true; startThrow(17, 0, 0); }
  }
  if (!keys[" "] && !keys["enter"]) G.spaceHeld = false;

  if (G.mode === "windup" && G.t >= 0.62) release();

  if (humans.length) {
    const n = Math.max(1, Math.ceil(dt / (1 / 240)));
    for (let i = 0; i < n; i++) step(dt / n);
  }

  if (G.mode === "roll") {
    sfx.roll(Math.hypot(ball.vx, ball.vz) * (ball.y > -0.5 ? 1 : 0), ball.state === "gutter");
    const passed = ball.z < HEAD_Z - 4 || ball.state === "pit";
    const stopped = Math.hypot(ball.vx, ball.vz) < 0.3;
    if (passed || stopped) G.settleT += dt; else G.settleT = 0;
    const calm = humans.every((h) => h.state !== "fall" || (h.tip > 1.5 && Math.hypot(h.vx, h.vz) < 0.4) || h.drop > 0.3);
    if ((G.settleT > 1.4 && calm) || G.settleT > 3.5) { G.settleT = 0; sfx.roll(0); evaluate(); }
  }
  if (G.mode === "sweep") updateSweep(real);

  const fearMax = humans.length ? animateHumans(dt, T) : 0;
  if (G.mode === "roll" && !G.impact) sfx.heartbeat(fearMax);
  else if (G.mode === "windup") sfx.heartbeat(0.3);

  updateBowler(real, T);
  if (ballMesh) updateLights(real, T, fearMax);
  updateCamera(real, T);

  if (msgTimer > 0) { msgTimer -= real; if (msgTimer <= 0) $("msg").classList.remove("show"); }
  renderer.render(scene, camera);
}

// ------------------------------------------------------------ boot
$("start").disabled = true;
requestAnimationFrame(frame);
loadAll()
  .then(() => {
    G.mode = "title";
    resetRack();
    for (const h of humans) h.lift = 0;
    $("start").disabled = false;
    $("loading").textContent = "";
  })
  .catch((e) => {
    console.error(e);
    $("loading").textContent = "Failed to load: " + e.message;
  });
