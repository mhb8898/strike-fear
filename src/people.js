// The people at the end of the lane. Each one is generated: a name, a job, a look,
// and a personality that decides how they stand, how they panic and how they sound.

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rand = (a, b) => a + Math.random() * (b - a);
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const FIRST = ["Gary", "Linda", "Dmitri", "Priya", "Kevin", "Marge", "Tobias", "Yuki", "Hank", "Delphine", "Omar", "Bev",
  "Stanley", "Ingrid", "Luis", "Agnes", "Chad", "Rosalind", "Nils", "Fatima", "Doug", "Esther", "Rafael", "Wendy", "Bruno",
  "Mabel", "Sanjay", "Gertrude", "Pete", "Olga", "Reza", "Shirley", "Ivan", "Noor", "Clive", "Tammy", "Hugo", "Darlene"];
const JOBS = ["accountant", "dentist", "mime", "life coach", "influencer", "plumber", "notary", "clown", "barista",
  "tax auditor", "taxidermist", "realtor", "crypto guy", "kindergarten teacher", "bowling champion (retired)", "magician",
  "insurance agent", "night guard", "podcaster", "funeral director", "yoga instructor", "pharmacist", "lawyer", "tourist"];

const SHIRTS = [0x7a1c1c, 0x2c4a6e, 0x3d5e3a, 0xb08a3c, 0x5b3a6e, 0xd0c8b8, 0x24343c, 0x8a4a2a, 0x6e6e6e, 0x1e1e2a, 0xc04a7a, 0x2a8a8a, 0xe0d040];
const PANTS = [0x12131c, 0x2a2a30, 0x3a2a1a, 0x1c2a40, 0x5a4a3a, 0x202020, 0x6a1a1a];
const HAIRS = [0x1a120c, 0x3a2414, 0x6b4a2a, 0xa88a50, 0x2a2a2a, 0x701c10, 0x0c0c0c, 0xd8d0c0, 0x8a8a8a];
const SKINS = [0xc99a7a, 0xb07c5a, 0x8a5a3c, 0xe0b898, 0x5e3c28, 0xd4a888, 0xf0c8a8];

// ------------------------------------------------------------ pose helpers
// A pose is a set of joint angles (radians). Both arms use the same signs:
//   aX < 0 swings the upper arm forward (toward the bowler), aZ > 0 lifts it out to the side,
//   aT > 0 twists it so the forearm folds in across the body, e >= 0 bends the elbow.
// Legs: lX < 0 swings the thigh forward, k >= 0 bends the knee, lz > 0 spreads the feet.
// Personalities only describe a held pose; poseHuman eases every joint toward it, so nobody snaps or buzzes.
const REST = {
  aLx: 0.04, aLz: 0.09, aLt: 0.3, eL: 0.24, aRx: 0.04, aRz: 0.09, aRt: 0.3, eR: 0.24,
  lLx: 0, lRx: 0, lz: 0.03, kL: 0.03, kR: 0.03, tX: 0, tY: 0, tZ: 0, hX: 0, hY: 0, hZ: 0, y: 0, x: 0, shiver: 0, ground: 1,
};
const KEYS = Object.keys(REST);
const base = () => ({ ...REST });
// blend the pose toward a partial target by w (0..1)
function mix(o, t, w) { if (w > 0) for (const k in t) o[k] += (t[k] - o[k]) * w; }
// same thing for a target written once for both arms / legs
function both(t) {
  const out = {};
  for (const k in t) {
    if (k === "ax") out.aLx = out.aRx = t[k]; else if (k === "az") out.aLz = out.aRz = t[k];
    else if (k === "at") out.aLt = out.aRt = t[k]; else if (k === "e") out.eL = out.eR = t[k];
    else if (k === "lx") out.lLx = out.lRx = t[k]; else if (k === "k") out.kL = out.kR = t[k];
    else out[k] = t[k];
  }
  return out;
}
// Getting down on the floor is a decision, not a blend: once down they stay down until properly calm again,
// and the easing does the travel, so nobody rests in a half-kneel.
function down(h, f, on = 0.42, off = 0.2) {
  if (f > on) h.isDown = true; else if (f < off) h.isDown = false;
  return h.isDown ? 1 : 0;
}
function lookAt(o, c, k = 0.5) { o.hY += Math.max(-0.7, Math.min(0.7, Math.atan2(c.bx - c.x, c.bz - c.z))) * k; }

// crouched small with the forearms over the head: what anyone does when it is really coming
const COWER = both({ ax: -2.05, az: 0.3, at: 0.55, e: 2.05, lx: -0.8, k: 1.35, lz: 0.06, tX: 0.5, hX: 0.4, hY: 0 });
const DANGLE = both({ ax: -2.95, az: 0.1, at: 0.3, e: 0.4, lx: 0.05, k: 0.35, lz: 0.04, tX: 0, tZ: 0, hX: -0.2 });

// ------------------------------------------------------------ personalities
export const PERSONALITIES = [
  {
    id: "screamer", title: "The Screamer", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["AAAAAAH!", "NOT LIKE THIS!", "SOMEBODY HELP!"],
    nervous: (sfx, h) => sfx.whimper(h.pitch, h.pan),
    panic: (sfx, h) => sfx.scream(h.pitch, h.pan, { dur: rand(2, 3) }),
    pose(o, f, p, c, T, s) {
      mix(o, both({ ax: -0.6, az: 0.1, at: 0.75, e: 2.1, tX: -0.04 }), smooth(0.25, 0.55, f)); // hands come up to the chest
      mix(o, both({ ax: -1.1, az: 0.5, at: 0.8, e: 2.4, lx: -0.3, k: 0.55, tX: -0.2, hX: -0.18 }), p); // hands on the cheeks, leaning away
      const w = Math.sin(T * 4.5 + s) * p; // shifting from foot to foot
      o.kL += Math.max(0, w) * 0.3; o.lLx -= Math.max(0, w) * 0.2; o.kR += Math.max(0, -w) * 0.3; o.lRx -= Math.max(0, -w) * 0.2;
      lookAt(o, c);
    },
  },
  {
    id: "prayer", title: "The Prayer", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["Please, not me!", "I've been good!", "I'll go to church, I swear!", "Forgive me!"],
    nervous: (sfx, h) => sfx.chant(h.pitch, h.pan),
    panic: (sfx, h) => sfx.chant(h.pitch, h.pan, true),
    last: (sfx, h) => sfx.scream(h.pitch, h.pan, { dur: 1.2, shape: "wail" }),
    pose(o, f, p, c, T, s, h) {
      const k = down(h, f);
      mix(o, both({ ax: -0.5, at: 0.8, e: 1.7, hX: 0.15 }), smooth(0.15, 0.4, f) * (1 - k)); // wringing the hands first
      mix(o, both({ lx: -0.12, k: 1.62, lz: 0.09, ax: -0.72, az: 0.0, at: 0.9, e: 1.95, tX: 0.1, hX: 0.3 }), k); // on the knees, hands clasped
      o.tX += Math.sin(T * 2.2 + s) * 0.05 * k; // rocking
      mix(o, both({ ax: -2.2, az: 0.35, at: 0.25, e: 0.7, tX: -0.1, hX: -0.4 }), p); // arms up, begging the ceiling
    },
  },
  {
    id: "macho", title: "The Tough Guy", idle: "FaceAngry", panicFace: "FaceAngry", lastFace: "FaceScream",
    lines: ["COME AT ME!", "I'm not scared of a BALL!", "I DO CROSSFIT!", "...mommy?"],
    nervous: (sfx, h) => sfx.yell(h.pitch, h.pan),
    panic: (sfx, h) => sfx.yell(h.pitch, h.pan),
    last: (sfx, h) => sfx.shriek(h.pitch, h.pan),
    pose(o, f, p, c, T, s, h) {
      const k = smooth(0.1, 0.4, f);
      mix(o, { // boxing guard, one foot forward
        aLx: -1.0, aLz: 0.25, aLt: 0.5, eL: 2.1, aRx: -0.75, aRz: 0.3, aRt: 0.5, eR: 2.25,
        lLx: -0.3, kL: 0.45, lRx: 0.25, kR: 0.35, lz: 0.1, tX: 0.12, tY: -0.3, hY: 0.3,
      }, k);
      const jab = smooth(0.4, 1, Math.sin(T * 3 + s)) * p;
      mix(o, { aLx: -1.5, eL: 0.25, aLt: 0.1 }, jab);
      o.y = Math.abs(Math.sin(T * 4 + s)) * 0.02 * k;
      lookAt(o, c, 0.6);
      if (h.lastDone) mix(o, COWER, 1);
    },
  },
  {
    id: "giggler", title: "The Giggler", idle: "FaceGrin", panicFace: "FaceGrin",
    lines: ["Ha ha, it's fine!", "This is FINE!", "HAHAHAHA", "I can't feel my face!"],
    nervous: (sfx, h) => sfx.laugh(h.pitch, h.pan),
    panic: (sfx, h) => sfx.laugh(h.pitch, h.pan, true),
    pose(o, f, p, c, T, s) {
      const k = smooth(0.2, 0.5, f), r = Math.sin(T * (5 + 3 * p) + s);
      mix(o, both({ ax: -0.3, az: 0.12, at: 1.0, e: 1.55, tX: 0.16, hX: -0.12 }), k); // holding the belly
      mix(o, both({ tX: 0.5, lx: -0.35, k: 0.6, hX: -0.3 }), p); // doubled over
      o.tX += r * 0.06 * k; o.hX -= r * 0.08 * k; // shaking with it
    },
  },
  {
    id: "weeper", title: "The Weeper", idle: "FaceCry", panicFace: "FaceCry",
    lines: ["I have KIDS!", "Why us?!", "I only came for the nachos!", "Tell my cat I love her!"],
    nervous: (sfx, h) => sfx.sob(h.pitch, h.pan),
    panic: (sfx, h) => sfx.sob(h.pitch, h.pan, true),
    pose(o, f, p, c, T, s) {
      const k = smooth(0.1, 0.4, f), sob = Math.max(0, Math.sin(T * 6 + s)) ** 2 * 0.06 * k;
      mix(o, both({ ax: -1.15, az: 0.2, at: 0.7, e: 2.45, tX: 0.2, hX: 0.4, lx: -0.2, k: 0.4, lz: 0.0 }), k); // face in the hands
      mix(o, both({ lx: -0.5, k: 0.95, tX: 0.32 }), p); // sinking
      o.tX += sob; o.hX += sob;
    },
  },
  {
    id: "fainter", title: "The Fainter", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["Oh my...", "I feel faint...", "Is it hot in here?"],
    nervous: (sfx, h) => sfx.gasp(h.pitch, h.pan),
    panic: (sfx, h) => sfx.swoon(h.pitch, h.pan),
    faints: true,
    pose(o, f, p, c, T, s) {
      const k = smooth(0.3, 0.8, f);
      mix(o, { aRx: -1.75, aRz: 0.5, aRt: 0.8, eR: 2.3, aLz: 0.5, eL: 0.45, tX: -0.12, hX: -0.35, kL: 0.25, kR: 0.15 }, k); // back of the hand to the forehead
      o.tZ += Math.sin(T * 1.8 + s) * 0.09 * k; // swaying
    },
  },
  {
    id: "dodger", title: "The Dodger", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["Left! No, RIGHT!", "Can't hit what you can't-", "NO NO NO NO"],
    nervous: (sfx, h) => sfx.nonono(h.pitch, h.pan),
    panic: (sfx, h) => sfx.nonono(h.pitch, h.pan, true),
    pose(o, f, p, c, T, s) {
      const k = smooth(0.2, 0.6, f), w = Math.sin(T * (2 + 2 * p) + s);
      mix(o, both({ lx: -0.45, k: 0.85, lz: 0.22, ax: -0.3, az: 0.75, at: 0.25, e: 0.75, tX: 0.15 }), k); // low, ready, arms out
      o.tZ += w * 0.28 * k; o.x = w * 0.05 * k; // feinting side to side
      o.kL += Math.max(0, w) * 0.25 * k; o.kR += Math.max(0, -w) * 0.25 * k;
      lookAt(o, c, 0.6);
    },
  },
  {
    id: "diva", title: "The Diva", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["If I must die... I SING!", "♪ AAAAAH ♪", "This is my final aria!"],
    nervous: (sfx, h) => sfx.om(h.pitch * 2.2, h.pan),
    panic: (sfx, h) => sfx.opera(h.pitch, h.pan),
    pose(o, f, p, c, T, s) {
      const k = smooth(0.2, 0.6, f);
      mix(o, { // one arm flung to the audience, one hand on the heart
        aRx: -0.35, aRz: 1.7, aRt: 0, eR: 0.25, aLx: -0.55, aLz: 0.05, aLt: 1.15, eL: 2.1,
        tX: -0.18, hX: -0.3, lLx: -0.22, kL: 0.12, lRx: 0.08,
      }, k);
      mix(o, { aRz: 2.2, aLx: -0.4, aLz: 1.5, aLt: 0, eL: 0.3, hX: -0.45 }, p); // the final note, arms wide
      o.tZ += Math.sin(T * 1.5 + s) * 0.05 * k;
    },
  },
  {
    id: "denier", title: "The Denier", idle: "FaceCalm", panicFace: "FaceCalm", lastFace: "FaceScream",
    lines: ["Nothing to see here.", "La la la la", "It's not coming for me.", "I'm not even a pin."],
    nervous: (sfx, h) => sfx.whistle(h.pitch, h.pan),
    panic: (sfx, h) => sfx.whistle(h.pitch, h.pan, true),
    last: (sfx, h) => sfx.scream(h.pitch, h.pan, { dur: 1, shape: "rise" }),
    pose(o, f, p, c, T, s, h) {
      const k = smooth(0.15, 0.5, f), side = h.slot % 2 ? 1 : -1;
      mix(o, both({ ax: 0.14, az: 0.16, at: 0.15, e: 0.55, hX: -0.15, tZ: 0.05 * side }), k); // hands in the pockets
      mix(o, { hY: 0.85 * side, lLx: -0.12, kL: 0.22 }, k); // looking anywhere else, weight on one leg
      o.tX += Math.sin(T * 1.6 + s) * 0.03 * k; // rocking on the heels
      if (h.lastDone) mix(o, COWER, 1);
    },
  },
  {
    id: "monk", title: "The Monk", idle: "FaceCalm", panicFace: "FaceCalm", lastFace: "FaceScream",
    lines: ["I am at peace.", "Ommmmm", "The ball is an illusion."],
    nervous: (sfx, h) => sfx.om(h.pitch, h.pan),
    panic: (sfx, h) => sfx.om(h.pitch, h.pan, true),
    last: (sfx, h) => sfx.scream(h.pitch * 1.1, h.pan, { dur: 1, shape: "warble" }),
    bald: true,
    pose(o, f, p, c, T, s, h) {
      mix(o, both({ ax: -0.62, az: 0.05, at: 0.95, e: 2.0, hX: 0.12, lz: 0.0 }), smooth(0.0, 0.3, f + 0.3)); // palms together
      if (h.lastDone) mix(o, COWER, 1);
    },
  },
  {
    id: "shiverer", title: "The Shiverer", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["S-s-so c-c-cold", "B-b-b-ball!", "I c-can't f-feel my legs"],
    nervous: (sfx, h) => sfx.chatter(h.pan),
    panic: (sfx, h) => { sfx.chatter(h.pan); return sfx.scream(h.pitch, h.pan, { dur: 1.4, shape: "warble" }); },
    pose(o, f, p, c, T, s) {
      const k = smooth(0.1, 0.4, f);
      mix(o, both({ ax: -0.5, az: 0.0, at: 1.25, e: 1.9, tX: 0.18, hX: 0.15, lx: -0.25, k: 0.5, lz: 0.0 }), k); // hugging themselves, knees together
      o.shiver = 0.3 + 0.7 * f;
    },
  },
  {
    id: "baby", title: "The Big Baby", idle: "FaceCry", panicFace: "FaceScream",
    lines: ["MOMMY!", "I want to go HOME!", "I'm telling!", "Not fair! NOT FAIR!"],
    nervous: (sfx, h) => sfx.mama(h.pitch, h.pan),
    panic: (sfx, h) => sfx.mama(h.pitch, h.pan, true),
    pose(o, f, p, c, T, s, h) {
      const k = down(h, f), kick = Math.sin(T * 5 + s) * k;
      mix(o, both({ ax: -1.0, az: 0.2, at: 0.7, e: 2.4, hX: 0.2, tX: 0.08 }), smooth(0.15, 0.4, f) * (1 - k)); // rubbing the eyes, still standing
      mix(o, both({ lx: -1.45, k: 0.2, lz: 0.24, ax: -1.2, az: 0.25, at: 0.7, e: 2.5, tX: -0.06, hX: 0.15 }), k); // sat down on the floor, fists in the eyes
      o.kL += Math.max(0, kick) * 0.55; o.kR += Math.max(0, -kick) * 0.55; // drumming the heels
    },
  },
];

// ------------------------------------------------------------ generator
let pool = [];
const recent = [];
export function resetPool() { pool = []; }
export function makeIdentity(avoid = []) {
  let pers = null;
  for (let tries = 0; tries < 14 && !pers; tries++) {
    if (!pool.length) pool = [...PERSONALITIES].sort(() => Math.random() - 0.5);
    const c = pool.pop();
    if (!avoid.includes(c.id) || tries > 12) pers = c;
  }
  const femaleish = Math.random() < 0.5;
  const hairStyles = femaleish ? ["HairLong", "HairLong", "HairBun", "HairShort"] : ["HairShort", "HairShort", "HairMohawk", null];
  let name = pick(FIRST);
  for (let i = 0; i < 20 && recent.includes(name); i++) name = pick(FIRST);
  recent.push(name); if (recent.length > 14) recent.shift();
  return {
    name, age: Math.floor(rand(19, 84)), job: pick(JOBS), pers,
    pitch: femaleish ? rand(520, 760) : rand(300, 470),
    vowel: pick(["a", "ae", "e"]),
    look: {
      shirt: pick(SHIRTS), pants: pick(PANTS), skin: pick(SKINS), hair: pick(HAIRS),
      hairStyle: pers.bald ? null : pick(hairStyles),
      hat: Math.random() < 0.35 ? pick(["HatTop", "HatCap", "HatHard"]) : null,
      glasses: Math.random() < 0.3, beard: !femaleish && Math.random() < 0.3, mustache: !femaleish && Math.random() < 0.25,
      tie: Math.random() < 0.25, body: femaleish ? "F" : "M", height: rand(0.88, 1.12), girth: Math.random() < 0.3 ? rand(1.15, 1.4) : rand(0.88, 1.08),
    },
  };
}

// Model dimensions (metres), mirrored from blender/build.py.
const HIP = 0.9, WAIST = 1.0, THIGH = 0.41, SHIN = 0.41, SOLE = 0.08, TOE = 0.19, HEEL = 0.085, KNEE_R = 0.066, SEAT = 0.1;

const PELVIS_SHARE = 0.75; // how much of a forward/back bend the pelvis takes

// The ankle keeps the sole flat while the shin is near upright; kneeling points the toes back, sitting lets the foot rest.
function ankle(a) {
  if (a > 0.5) return -0.5 + (1.2 + 0.5) * smooth(0.5, 1.2, a);
  if (a < -0.5) return 0.5 - 0.6 * smooth(0.5, 1.2, -a);
  return -a;
}
// Joint measurements of the old rigid model; a skinned MPFB body brings its own (h.dims, from assets/human2.json).
const RIGID = { hip: HIP, waist: WAIST, thigh: THIGH, shin: SHIN, sole: SOLE, toe: TOE, heel: HEEL, kneeR: KNEE_R };

// lowest point of a leg below the hip joint, so the body can be set down on whatever touches the floor first
function legLow(D, lx, k, lz) {
  const cz = Math.cos(lz), b = lx + k, c = b + ankle(b);
  const kneeY = -D.thigh * Math.cos(lx), ankY = kneeY - D.shin * Math.cos(b);
  const soleY = ankY - D.sole * Math.cos(c);
  return Math.min(kneeY - (D.kneeR || KNEE_R), soleY - D.toe * Math.sin(c), soleY + D.heel * Math.sin(c), ankY - D.toe * Math.sin(c), ankY + 0.16 * Math.min(0, Math.sin(c))) * cz;
}

function ease(h, o, T, rate) {
  const dt = h.poseT === undefined ? 1 : Math.max(0, Math.min(0.05, T - h.poseT));
  h.poseT = T;
  if (!h.pose) { h.pose = { ...o }; return h.pose; }
  const a = h.poseT === undefined || dt >= 1 ? 1 : 1 - Math.exp(-dt * rate);
  for (const k of KEYS) h.pose[k] += (o[k] - h.pose[k]) * a;
  return h.pose;
}

function write(h, q) {
  const ground = q.ground;
  const P = h.parts;
  const C = h.cut, kL = Math.max(0, q.kL), kR = Math.max(0, q.kR); // a severed limb is left as it was
  P.ArmL.rotation.set(q.aLx, -q.aLt, q.aLz); if (!C.has("ArmL")) P.ForeL.rotation.set(-Math.max(0, q.eL), 0, 0);
  P.ArmR.rotation.set(q.aRx, q.aRt, -q.aRz); if (!C.has("ArmR")) P.ForeR.rotation.set(-Math.max(0, q.eR), 0, 0);
  P.LegL.rotation.set(q.lLx, 0, q.lz); if (!C.has("LegL")) { P.ShinL.rotation.set(kL, 0, 0); P.FootL.rotation.set(ankle(q.lLx + kL), 0, 0); }
  P.LegR.rotation.set(q.lRx, 0, -q.lz); if (!C.has("LegR")) { P.ShinR.rotation.set(kR, 0, 0); P.FootR.rotation.set(ankle(q.lRx + kR), 0, 0); }
  // Bending happens mostly at the hip joints, not at the belt: the pelvis pitches about the line through both hip
  // joints (so the legs stay attached) and carries the waist with it; the chest only bends the rest of the way.
  // Euler XYZ makes Rx(pel)·Rx(tX - pel)·Ry·Rz = Rx(tX)·Ry·Rz, so the torso keeps its full rotation and only moves.
  const pel = Math.max(-0.35, Math.min(1.1, q.tX * PELVIS_SHARE));
  P.Hips.rotation.set(pel, 0, 0);
  const D = h.dims || RIGID;
  P.Torso.position.set(0, D.hip + (D.waist - D.hip) * Math.cos(pel), (D.waist - D.hip) * Math.sin(pel));
  P.Torso.rotation.set(q.tX, q.tY, q.tZ);
  P.Head.rotation.set(q.hX, q.hY, q.hZ);
  let y = q.y;
  if (ground > 0) {
    const low = Math.min(legLow(D, q.lLx, kL, q.lz), legLow(D, q.lRx, kR, q.lz), -SEAT);
    y += (-low - D.hip) * ground;
  }
  h.root.position.set(q.x, y, 0);
}

// Standing (or dangling from the rope): f is fear 0..1, c says where the ball is.
export function poseHuman(h, f, T, c) {
  const o = base(), p = smooth(0.55, 0.9, f), s = h.seed;
  const hang = smooth(0.05, 0.4, h.lift || 0);
  h.id.pers.pose(o, f, p, c, T, s, h);
  // being alive: breathing, shifting weight, glancing about
  const calm = 1 - smooth(0.2, 0.7, f);
  o.tX += Math.sin(T * 1.7 + s) * 0.012;
  o.aLz += Math.sin(T * 1.7 + s) * 0.008; o.aRz += Math.sin(T * 1.7 + s) * 0.008;
  o.tZ += Math.sin(T * 0.45 + s) * 0.02 * calm;
  o.hY += Math.sin(T * 0.37 + s * 2) * 0.14 * calm; o.hX += Math.sin(T * 0.53 + s) * 0.04 * calm;
  if (hang > 0) {
    mix(o, DANGLE, hang);
    const kick = Math.sin(T * 3 + s) * hang;
    o.lLx += kick * 0.22; o.lRx -= kick * 0.22; o.kL += Math.max(0, -kick) * 0.4; o.kR += Math.max(0, kick) * 0.4;
    o.shiver = 0;
  }
  o.ground = 1 - hang;
  const q = { ...ease(h, o, T, 9) };
  // fear shows as a fine tremor in the head and hands, not as the whole body buzzing
  const tr = 0.012 * smooth(0.35, 1, f) + 0.03 * o.shiver;
  q.hY += Math.sin(T * 29 + s) * tr; q.hZ += Math.sin(T * 23 + s * 3) * tr * 0.6;
  q.eL += Math.sin(T * 31 + s) * tr * 1.5; q.eR += Math.sin(T * 27 + s * 2) * tr * 1.5;
  q.tZ += Math.sin(T * 33 + s) * tr * 0.35 * o.shiver; q.kL += Math.max(0, Math.sin(T * 30 + s)) * tr * o.shiver; q.kR += Math.max(0, Math.sin(T * 26 + s)) * tr * o.shiver;
  write(h, q);
}

// Knocked over: thrown limbs while going down, then a still sprawl.
export function poseFallen(h, T) {
  const o = base(), s = h.seed, v = (n) => Math.sin(s * n) * 0.5 + 0.5; // per-person variety
  if (!h.landed) {
    const w = Math.sin(T * 6 + s);
    mix(o, {
      aLx: -0.5 + w * 0.25, aLz: 1.7, aLt: 0, eL: 0.6, aRx: -0.5 - w * 0.25, aRz: 1.7, aRt: 0, eR: 0.6,
      lLx: -0.45 + w * 0.2, kL: 0.7, lRx: 0.2 - w * 0.2, kR: 0.45, lz: 0.12, hX: -0.25, hY: w * 0.15,
    }, 1);
  } else {
    const faint = h.downCause === "faint";
    mix(o, {
      aLx: 0, aLz: faint ? 1.4 : 0.9 + v(3) * 1.3, aLt: 0, eL: 0.25 + v(5) * 0.9, aRx: 0, aRz: faint ? 1.4 : 0.9 + v(7) * 1.3, aRt: 0, eR: 0.25 + v(11) * 0.9,
      lLx: -0.1, kL: v(13) * 0.9, lRx: 0.05, kR: v(17) * 0.5, lz: 0.1 + v(19) * 0.15, hY: (v(23) - 0.5) * 1.4, hX: 0,
    }, 1);
  }
  o.ground = 0; // the tip-over carries the body from here; ease off whatever kneel or sit they were in
  const q = ease(h, o, T, h.landed ? 5 : 8);
  if (h.landed && h.still > 1.5 && Math.random() < 0.012) { // the occasional twitch
    const k = pick(["eL", "eR", "kL", "kR"]); q[k] += rand(0.2, 0.5);
  }
  write(h, q);
}

export function faceFor(h, f) {
  const pers = h.id.pers;
  if (h.state !== "stand") return "FaceScream";
  if (h.lastDone && pers.lastFace) return pers.lastFace;
  return f > 0.55 ? pers.panicFace : pers.idle;
}

export const FACES = ["FaceCalm", "FaceScream", "FaceGrin", "FaceCry", "FaceAngry"];
export const ACCESSORIES = ["HairShort", "HairLong", "HairBun", "HairMohawk", "HatTop", "HatCap", "HatHard", "Glasses", "Beard", "Mustache", "Tie"];
