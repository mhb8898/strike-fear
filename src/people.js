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
// Arm convention: armL is on +x; rotation.z > 0 lifts it outward, rotation.x < 0 swings it forward (toward the bowler).
function base() {
  return { aLx: 0, aLz: 0.08, aRx: 0, aRz: -0.08, lLx: 0, lRx: 0, lz: 0, tX: 0, tZ: 0, hX: 0, hY: 0, y: 0, x: 0 };
}
function panicArms(o, p, T, s) {
  const fl = Math.sin(T * 17 + s) * 0.35 * p;
  o.aLz = o.aLz * (1 - p) + (2.55 + fl) * p; o.aRz = o.aRz * (1 - p) - (2.55 - fl) * p;
  o.aLx = o.aLx * (1 - p) - 0.35 * p; o.aRx = o.aRx * (1 - p) - 0.35 * p;
}
function runInPlace(o, p, T, s, k = 0.55) { const r = Math.sin(T * 15 + s) * k * p; o.lLx += r; o.lRx -= r; }
function lookAt(o, c, k = 0.5) { o.hY += Math.max(-0.9, Math.min(0.9, Math.atan2(c.bx - c.x, c.bz - c.z))) * k; }

// ------------------------------------------------------------ personalities
export const PERSONALITIES = [
  {
    id: "screamer", title: "The Screamer", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["AAAAAAH!", "NOT LIKE THIS!", "SOMEBODY HELP!"],
    nervous: (sfx, h) => sfx.whimper(h.pitch, h.pan),
    panic: (sfx, h) => sfx.scream(h.pitch, h.pan, { dur: rand(2, 3) }),
    pose(o, f, p, c, T, s) {
      const cw = smooth(0.25, 0.55, f) * (1 - p);
      o.aLx = o.aRx = -1.9 * cw; o.aLz += 0.3 * cw; o.aRz -= 0.3 * cw;
      panicArms(o, p, T, s); runInPlace(o, p, T, s);
      o.tX = -0.22 * p - 0.12 * cw; o.hY += Math.sin(T * 19 + s) * 0.18 * p; lookAt(o, c);
    },
  },
  {
    id: "prayer", title: "The Prayer", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["Please, not me!", "I've been good!", "I'll go to church, I swear!", "Forgive me!"],
    nervous: (sfx, h) => sfx.chant(h.pitch, h.pan),
    panic: (sfx, h) => sfx.chant(h.pitch, h.pan, true),
    last: (sfx, h) => sfx.scream(h.pitch, h.pan, { dur: 1.2, shape: "wail" }),
    pose(o, f, p, c, T, s) {
      const k = smooth(0.15, 0.5, f); // drops to the knees
      o.y = -0.42 * k; o.lLx = o.lRx = 1.35 * k;
      o.aLx = o.aRx = -1.15 * k - 0.4 * p; o.aLz = -0.32 * k; o.aRz = 0.32 * k;
      o.tX = 0.18 * k * (1 - p) + Math.sin(T * (4 + 6 * p) + s) * 0.12 * k; // rocking, bowing
      o.hX = 0.25 * k * (1 - p) - 0.4 * p;
    },
  },
  {
    id: "macho", title: "The Tough Guy", idle: "FaceAngry", panicFace: "FaceAngry", lastFace: "FaceScream",
    lines: ["COME AT ME!", "I'm not scared of a BALL!", "I DO CROSSFIT!", "...mommy?"],
    nervous: (sfx, h) => sfx.yell(h.pitch, h.pan),
    panic: (sfx, h) => sfx.yell(h.pitch, h.pan),
    last: (sfx, h) => sfx.shriek(h.pitch, h.pan),
    pose(o, f, p, c, T, s, h) {
      const k = smooth(0.1, 0.4, f), bounce = Math.abs(Math.sin(T * 7 + s));
      o.aLx = o.aRx = -1.7 * k; o.aLz = -0.25 * k; o.aRz = 0.25 * k; // fists up
      o.aLx += Math.sin(T * 9 + s) * 0.25 * p; o.aRx += Math.cos(T * 9 + s) * 0.25 * p; // jabbing
      o.y = bounce * 0.05 * k; o.tX = 0.12 * k; lookAt(o, c, 0.8);
      if (h.lastDone) { panicArms(o, 1, T, s); runInPlace(o, 1, T, s, 0.8); o.tX = -0.3; }
    },
  },
  {
    id: "giggler", title: "The Giggler", idle: "FaceGrin", panicFace: "FaceGrin",
    lines: ["Ha ha, it's fine!", "This is FINE!", "HAHAHAHA", "I can't feel my face!"],
    nervous: (sfx, h) => sfx.laugh(h.pitch, h.pan),
    panic: (sfx, h) => sfx.laugh(h.pitch, h.pan, true),
    pose(o, f, p, c, T, s) {
      const k = smooth(0.2, 0.5, f), r = Math.sin(T * (6 + 8 * p) + s);
      o.tX = r * 0.25 * k - 0.1 * p; // doubling over and snapping back
      o.aLx = o.aRx = -0.9 * k; o.aLz = -0.4 * k; o.aRz = 0.4 * k; // clutching the belly
      o.hX = -r * 0.3 * k; o.hY = Math.sin(T * 3 + s) * 0.3 * p;
    },
  },
  {
    id: "weeper", title: "The Weeper", idle: "FaceCry", panicFace: "FaceCry",
    lines: ["I have KIDS!", "Why us?!", "I only came for the nachos!", "Tell my cat I love her!"],
    nervous: (sfx, h) => sfx.sob(h.pitch, h.pan),
    panic: (sfx, h) => sfx.sob(h.pitch, h.pan, true),
    pose(o, f, p, c, T, s) {
      const k = smooth(0.1, 0.4, f), jerk = Math.max(0, Math.sin(T * 9 + s)) * 0.12;
      o.aLx = o.aRx = -2.55 * k; o.aLz = -0.4 * k; o.aRz = 0.4 * k; // hands over face
      o.tX = 0.2 * k + jerk; o.hX = 0.35 * k + jerk; o.y = -0.08 * p;
      o.lz = 0.12 * p; // knees buckling in
    },
  },
  {
    id: "fainter", title: "The Fainter", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["Oh my...", "I feel faint...", "Is it hot in here?"],
    nervous: (sfx, h) => sfx.gasp(h.pitch, h.pan),
    panic: (sfx, h) => sfx.swoon(h.pitch, h.pan),
    faints: true,
    pose(o, f, p, c, T, s) {
      const k = smooth(0.3, 0.8, f), sway = Math.sin(T * 2.2 + s) * 0.15 * k;
      o.tZ = sway; o.tX = -0.15 * k; o.aRx = -2.3 * k; o.aRz = 0.3 * k; // back of the hand to the forehead
      o.hX = -0.4 * k; o.aLz = 0.4 * k;
    },
  },
  {
    id: "dodger", title: "The Dodger", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["Left! No, RIGHT!", "Can't hit what you can't-", "NO NO NO NO"],
    nervous: (sfx, h) => sfx.nonono(h.pitch, h.pan),
    panic: (sfx, h) => sfx.nonono(h.pitch, h.pan, true),
    pose(o, f, p, c, T, s, h) {
      const k = smooth(0.2, 0.6, f), w = Math.sin(T * (3 + 6 * p) + s);
      o.tZ = w * 0.45 * k; o.x = w * 0.04 * k; // feet stuck, body bending like a reed
      o.y = Math.abs(Math.sin(T * 8 + s)) * 0.12 * p;
      o.aLz = 1.2 * k + w * 0.5; o.aRz = -1.2 * k + w * 0.5;
      runInPlace(o, p, T, s, 0.4); lookAt(o, c, 0.8);
    },
  },
  {
    id: "diva", title: "The Diva", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["If I must die... I SING!", "♪ AAAAAH ♪", "This is my final aria!"],
    nervous: (sfx, h) => sfx.om(h.pitch * 2.2, h.pan),
    panic: (sfx, h) => sfx.opera(h.pitch, h.pan),
    pose(o, f, p, c, T, s) {
      const k = smooth(0.2, 0.6, f);
      o.aRz = -1.5 * k - 0.3 * p; o.aRx = -0.7 * k; // arm flung out to the audience
      o.aLx = -1.6 * k; o.aLz = -0.65 * k; // hand on heart
      o.tX = -0.25 * k; o.hX = -0.35 * k; o.tZ = Math.sin(T * 1.5 + s) * 0.06 * k;
    },
  },
  {
    id: "denier", title: "The Denier", idle: "FaceCalm", panicFace: "FaceCalm", lastFace: "FaceScream",
    lines: ["Nothing to see here.", "La la la la", "It's not coming for me.", "I'm not even a pin."],
    nervous: (sfx, h) => sfx.whistle(h.pitch, h.pan),
    panic: (sfx, h) => sfx.whistle(h.pitch, h.pan, true),
    last: (sfx, h) => sfx.scream(h.pitch, h.pan, { dur: 1, shape: "rise" }),
    pose(o, f, p, c, T, s, h) {
      const k = smooth(0.15, 0.5, f);
      o.aLx = o.aRx = 0.45 * k; o.aLz = -0.12 * k; o.aRz = 0.12 * k; // hands behind back
      o.hY = (h.i % 2 ? 1 : -1) * 1.0 * k; o.hX = -0.3 * k; // looking anywhere else
      o.y = Math.abs(Math.sin(T * 2 + s)) * 0.03 * k; // casual bounce
      if (h.lastDone) { panicArms(o, 1, T, s); o.hY = 0; }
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
      const k = smooth(0.0, 0.3, f + 0.3);
      o.aLz = 0.75 * k; o.aRz = -0.75 * k; o.aLx = o.aRx = -0.55 * k; // palms out
      o.hX = 0.15 * k; o.y = Math.sin(T * 0.8 + s) * 0.015;
      if (h.lastDone) { panicArms(o, 1, T, s); runInPlace(o, 1, T, s, 0.7); }
    },
  },
  {
    id: "shiverer", title: "The Shiverer", idle: "FaceCalm", panicFace: "FaceScream",
    lines: ["S-s-so c-c-cold", "B-b-b-ball!", "I c-can't f-feel my legs"],
    nervous: (sfx, h) => sfx.chatter(h.pan),
    panic: (sfx, h) => { sfx.chatter(h.pan); return sfx.scream(h.pitch, h.pan, { dur: 1.4, shape: "warble" }); },
    pose(o, f, p, c, T, s) {
      const k = smooth(0.1, 0.4, f), sh = Math.sin(T * 60 + s) * (0.03 + 0.08 * f);
      o.aLx = o.aRx = -1.25 * k; o.aLz = -0.55 * k; o.aRz = 0.55 * k; // hugging themselves
      o.x = sh; o.tZ = sh * 3; o.hY += sh * 4; o.tX = 0.15 * k; o.lz = 0.1 * f;
    },
  },
  {
    id: "baby", title: "The Big Baby", idle: "FaceCry", panicFace: "FaceScream",
    lines: ["MOMMY!", "I want to go HOME!", "I'm telling!", "Not fair! NOT FAIR!"],
    nervous: (sfx, h) => sfx.mama(h.pitch, h.pan),
    panic: (sfx, h) => sfx.mama(h.pitch, h.pan, true),
    pose(o, f, p, c, T, s) {
      const k = smooth(0.15, 0.5, f), stomp = Math.sin(T * 10 + s);
      o.aLx = o.aRx = -2.2 * k; o.aLz = -0.6 * k; o.aRz = 0.6 * k; // fists in the eyes
      o.lLx = Math.max(0, stomp) * 0.6 * k; o.lRx = Math.max(0, -stomp) * 0.6 * k; // stomping tantrum
      o.y = -0.05 * k; o.hX = 0.2 * k;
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
      tie: Math.random() < 0.25, height: rand(0.88, 1.12), girth: Math.random() < 0.3 ? rand(1.15, 1.4) : rand(0.88, 1.08),
    },
  };
}

export function poseHuman(h, f, T, c) {
  const P = h.parts, o = base(), p = smooth(0.55, 0.9, f);
  h.id.pers.pose(o, f, p, c, T, h.seed, h);
  // everyone trembles, more when afraid
  const amp = 0.002 + 0.025 * f;
  h.root.position.set(o.x + Math.sin(T * 47 + h.seed) * amp, o.y, Math.cos(T * 53 + h.seed) * amp * 0.6);
  P.ArmL.rotation.set(o.aLx, 0, o.aLz); P.ArmR.rotation.set(o.aRx, 0, o.aRz);
  P.LegL.rotation.set(o.lLx, 0, o.lz); P.LegR.rotation.set(o.lRx, 0, -o.lz);
  P.Torso.rotation.set(o.tX, 0, o.tZ);
  P.Head.rotation.set(o.hX, o.hY, 0);
}

export function faceFor(h, f) {
  const pers = h.id.pers;
  if (h.state !== "stand") return "FaceScream";
  if (h.lastDone && pers.lastFace) return pers.lastFace;
  return f > 0.55 ? pers.panicFace : pers.idle;
}

export const FACES = ["FaceCalm", "FaceScream", "FaceGrin", "FaceCry", "FaceAngry"];
export const ACCESSORIES = ["HairShort", "HairLong", "HairBun", "HairMohawk", "HatTop", "HatCap", "HatHard", "Glasses", "Beard", "Mustache", "Tie"];
