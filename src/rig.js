// Skinned MPFB humans (assets/human2.glb) driven by the same joint angles as the old rigid humans.
//
// people.js still poses a hierarchy of plain "part" nodes (LegL > ShinL > FootL, Hips, Torso > ArmL > ForeL, Head),
// all with identity rest rotations, exactly like the old model. Here every bone takes the world rotation of its
// part on top of its own rest rotation:  bone world = O(part) * A(bone)  =>  local q = (O_p A_p)^-1 * O * A,
// where A is the bone's rest rotation in the armature frame. The skeleton was re-rested in Blender to the old
// pose (arms down, legs straight), so a zero angle still means "standing at ease".
import * as THREE from "three";
import { clone as skClone } from "three/addons/utils/SkeletonUtils.js";

// bone -> part whose rotation it follows ([a, b, t] blends between two parts); unlisted bones follow their parent
const FOLLOW = {
  pelvis: "Hips", spine_01: ["Hips", "Torso", 0.45], spine_02: ["Hips", "Torso", 0.8], spine_03: "Torso",
  clavicle_l: "Torso", clavicle_r: "Torso", neck_01: ["Torso", "Head", 0.45], head: "Head",
  upperarm_l: "ArmL", lowerarm_l: "ForeL", hand_l: "ForeL", upperarm_r: "ArmR", lowerarm_r: "ForeR", hand_r: "ForeR",
  thigh_l: "LegL", calf_l: "ShinL", foot_l: "FootL", thigh_r: "LegR", calf_r: "ShinR", foot_r: "FootR",
};
// the part each limb hangs from, for gore (bone subtree that comes off)
export const LIMB_BONE = { ArmL: "upperarm_l", ArmR: "upperarm_r", LegL: "thigh_l", LegR: "thigh_r", Head: "neck_01" };
// where a part "is" in the world (labels, blood): the bone at its joint
const PART_BONE = {
  Head: "head", Torso: "spine_03", Hips: "pelvis", ArmL: "upperarm_l", ArmR: "upperarm_r", ForeL: "lowerarm_l", ForeR: "lowerarm_r",
  LegL: "thigh_l", LegR: "thigh_r", ShinL: "calf_l", ShinR: "calf_r", FootL: "foot_l", FootR: "foot_r",
};

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
// glTF names are made unique on load (both bodies have a "head", so one becomes "head_1"); the loader keeps the original
const bname = (b) => b.userData.name || b.name;

/** Measure a template armature once: rest rotations in the armature frame, bones in parent-first order. */
export function prepareTemplate(tpl) {
  const bones = [];
  tpl.traverse((o) => { if (o.isBone) bones.push(o); });
  const rest = {};
  for (const b of bones) { // traverse is parent-first, so the parent's A is ready
    const pa = b.parent && b.parent.isBone ? rest[bname(b.parent)] : null;
    rest[bname(b)] = (pa ? pa.clone() : new THREE.Quaternion()).multiply(b.quaternion);
  }
  tpl.userData.rig = { order: bones.map(bname), rest };
}

/** The old part hierarchy, as invisible nodes the pose code writes to. */
function makeParts() {
  const P = {};
  const node = (n, parent) => { const o = new THREE.Object3D(); o.name = n; P[n] = o; if (parent) parent.add(o); return o; };
  const root = new THREE.Object3D();
  for (const s of ["L", "R"]) {
    node("Foot" + s, node("Shin" + s, node("Leg" + s, root)));
  }
  node("Hips", root);
  const torso = node("Torso", root);
  for (const s of ["L", "R"]) node("Fore" + s, node("Arm" + s, torso));
  node("Head", torso);
  node("Eyes", P.Head); // no children: the eye-widening loop has nothing to do yet
  return { root, P };
}

/** Clone a template armature into a new person. Returns the armature (scene root), its parts and bone lookup. */
export function makeRigHuman(tpl) {
  const root = skClone(tpl);
  const bones = {};
  root.traverse((o) => { if (o.isBone) bones[bname(o)] = o; });
  const { root: vroot, P } = makeParts();
  return { root, bones, vroot, parts: P, rig: tpl.userData.rig };
}

const O = {};
const _wq = new THREE.Quaternion();
function worldQ(part) { // rotation of a part relative to the virtual root
  _wq.identity();
  const chain = [];
  for (let o = part; o && o.parent; o = o.parent) chain.push(o);
  for (let i = chain.length - 1; i >= 0; i--) _wq.multiply(chain[i].quaternion);
  return _wq;
}

/** Write the parts' current rotations onto the bones. Call after the pose code each frame. */
export function applyRig(h) {
  const { rig, bones, vparts } = h.rigged;
  const want = {};
  for (const n in vparts) want[n] = worldQ(vparts[n]).clone();
  for (const name of rig.order) {
    const b = bones[name];
    const f = FOLLOW[name];
    let o;
    const pName = b.parent && b.parent.isBone ? bname(b.parent) : null;
    if (!f) o = pName ? O[pName] : _q.identity();
    else if (typeof f === "string") o = want[f];
    else o = _q2.copy(want[f[0]]).slerp(want[f[1]], f[2]);
    O[name] = (O[name] || new THREE.Quaternion()).copy(o);
    // q = (O_p A_p)^-1 * O * A
    const q = b.quaternion.copy(O[name]).multiply(rig.rest[name]);
    if (pName) q.premultiply(_q.copy(O[pName]).multiply(rig.rest[pName]).invert());
  }
  keepHandsOutOfHead(h);
}

// The poses were tuned on the old cartoon head and wider shoulders: on a real head the same "hands to the face"
// angles put the fingers inside the skull. After posing, swing each upper arm (about the shoulder) until the hand
// rests on the head's surface instead.
const _C = new THREE.Vector3(), _P = new THREE.Vector3(), _S = new THREE.Vector3(), _T = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _wq2 = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const HEAD_CLEAR = 0.15; // skull centre to the middle of the hand, at height 1 (head radius + half a hand)
function keepHandsOutOfHead(h) {
  const B = h.rigged.bones;
  if (!B.head || h.cut.has("Head")) return;
  h.root.updateMatrixWorld(true);
  const s = h.root.getWorldScale(_a).x;
  B.head.localToWorld(_C.set(0, 0.075 / s, 0.02 / s)); // skull centre: up the head bone, a touch forward
  const R = HEAD_CLEAR * s;
  for (const side of ["l", "r"]) {
    if (h.cut.has(side === "l" ? "ArmL" : "ArmR")) continue;
    const up = B["upperarm_" + side], elbow = B["lowerarm_" + side], hand = B["middle_01_" + side] || B["hand_" + side];
    for (let it = 0; it < 4; it++) {
      // the point of the forearm (elbow to knuckles) nearest the skull: a forearm across the face counts too
      elbow.getWorldPosition(_S);
      hand.getWorldPosition(_P);
      _a.subVectors(_P, _S);
      const t = Math.max(0, Math.min(1, _b.subVectors(_C, _S).dot(_a) / Math.max(1e-8, _a.lengthSq())));
      _P.copy(_S).addScaledVector(_a, t);
      const d = _P.distanceTo(_C);
      if (d >= R) break;
      up.getWorldPosition(_S);
      _T.subVectors(_P, _C);
      if (_T.lengthSq() < 1e-8) _T.set(0, 0, 1);
      _T.setLength(R * 1.02).add(_C); // the nearest point on the clear sphere
      _a.subVectors(_P, _S).normalize();
      _b.subVectors(_T, _S).normalize();
      _wq2.setFromUnitVectors(_a, _b); // world-space swing about the shoulder
      up.getWorldQuaternion(_pq);
      _pq.premultiply(_wq2);
      up.parent.getWorldQuaternion(_wq2).invert();
      up.quaternion.copy(_wq2.multiply(_pq));
      up.updateMatrixWorld(true);
    }
  }
}

// ------------------------------------------------------------ resting on the floor
// A downed body used to be laid flat as a rigid plank lifted a fixed 0.15 m, whatever its limbs were doing, so
// side falls put an arm and half the chest through the deck. Here the trunk is set down on its lowest point and
// any limb still under the floor swings up about its shoulder/hip until it lies on the boards.
const TRUNK = [["pelvis", 0.15], ["spine_02", 0.13], ["spine_03", 0.16], ["neck_01", 0.06], ["head", 0.1, 0.075],
  ["upperarm_l", 0.085], ["upperarm_r", 0.085], ["thigh_l", 0.11], ["thigh_r", 0.11]]; // shoulders and hips for side falls
const LIMBS = [
  ["upperarm_l", [["lowerarm_l", 0.045], ["hand_l", 0.035], ["middle_03_l", 0.015], ["thumb_03_l", 0.012]]],
  ["upperarm_r", [["lowerarm_r", 0.045], ["hand_r", 0.035], ["middle_03_r", 0.015], ["thumb_03_r", 0.012]]],
  ["thigh_l", [["calf_l", 0.06], ["foot_l", 0.09], ["ball_l", 0.06]]],
  ["thigh_r", [["calf_r", 0.06], ["foot_r", 0.09], ["ball_r", 0.06]]],
];
const _F = new THREE.Vector3(), _G = new THREE.Vector3();
function pointOf(B, name, up, s, out) { // a bone's joint, or a point `up` metres along it (the skull centre)
  return up ? B[name].localToWorld(out.set(0, up / s, 0)) : B[name].getWorldPosition(out);
}

/** Call after the holder (h.g) has its final transform. floor: world y of the deck under this body.
 *  amount 0..1 blends the trunk lift in as the body tips flat. Returns how far the trunk was lifted. */
export function restOnFloor(h, floor, amount) {
  const B = h.rigged.bones;
  h.g.updateMatrixWorld(true);
  const s = h.root.getWorldScale(_a).x, girth = h.id.look.girth || 1;
  let low = Infinity;
  for (const [n, r, up] of TRUNK) {
    if (n === "head" && h.cut.has("Head")) continue;
    low = Math.min(low, pointOf(B, n, up, s, _F).y - r * s * (n === "head" ? 1 : girth));
  }
  const lift = (floor - low) * amount;
  if (lift !== 0) { h.g.position.y += lift; h.g.updateMatrixWorld(true); }
  for (const [top, pts] of LIMBS) {
    const limb = top.startsWith("upperarm") ? (top.endsWith("l") ? "ArmL" : "ArmR") : (top.endsWith("l") ? "LegL" : "LegR");
    if (h.cut.has(limb)) continue;
    const root = B[top];
    for (let it = 0; it < 3; it++) {
      let worst = 0, wi = -1;
      for (let i = 0; i < pts.length; i++) {
        const pen = floor + pts[i][1] * s - B[pts[i][0]].getWorldPosition(_F).y;
        if (pen > worst) { worst = pen; wi = i; }
      }
      if (wi < 0 || worst < 0.004) break;
      root.getWorldPosition(_S);
      B[pts[wi][0]].getWorldPosition(_P);
      const len = _P.distanceTo(_S);
      _T.copy(_P); _T.y += worst;
      _G.subVectors(_T, _S);
      if (_G.length() < 1e-6) break;
      _G.setLength(len); // stay on the limb's sphere about its joint
      _a.subVectors(_P, _S).normalize();
      _b.copy(_G).normalize();
      _wq2.setFromUnitVectors(_a, _b);
      root.getWorldQuaternion(_pq);
      _pq.premultiply(_wq2);
      root.parent.getWorldQuaternion(_wq2).invert();
      root.quaternion.copy(_wq2.multiply(_pq));
      root.updateMatrixWorld(true);
    }
  }
  return lift;
}

/** World position of a part (its joint), like Object3D.getWorldPosition on the old rigid parts. */
export function partWorld(h, part, out) {
  const b = h.rigged.bones[PART_BONE[part] || "head"];
  return b.getWorldPosition(out);
}

// ------------------------------------------------------------ gore on a skinned body
const _v = new THREE.Vector3(), _c = new THREE.Vector3();

/** Cut a limb off: bake its current skinned shape (body, hair, eyes ...) into a loose mesh, collapse it on the body. */
export function severLimb(h, part) {
  const top = h.rigged.bones[LIMB_BONE[part]];
  const keep = new Set();
  top.traverse((o) => { if (o.isBone) keep.add(o); });
  const group = new THREE.Group();
  const center = new THREE.Vector3();
  let n = 0;
  const pieces = [];
  h.root.updateMatrixWorld(true);
  h.root.traverse((m) => {
    if (!m.isSkinnedMesh || !m.visible) return;
    const g = m.geometry, sk = m.skeleton;
    const idx = g.attributes.skinIndex, wt = g.attributes.skinWeight, pos = g.attributes.position;
    const inLimb = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (keep.has(sk.bones[idx.getComponent(i, k)])) w += wt.getComponent(i, k);
      inLimb[i] = w > 0.5 ? 1 : 0;
    }
    const tris = [];
    const index = g.index ? g.index.array : null;
    const nt = index ? index.length : pos.count;
    for (let t = 0; t < nt; t += 3) {
      const a = index ? index[t] : t, b = index ? index[t + 1] : t + 1, c = index ? index[t + 2] : t + 2;
      if (inLimb[a] && inLimb[b] && inLimb[c]) tris.push(a, b, c);
    }
    if (!tris.length) return;
    const out = new Float32Array(tris.length * 3);
    tris.forEach((vi, j) => {
      m.getVertexPosition(vi, _v); // skinned, current pose, mesh-local
      _v.applyMatrix4(m.matrixWorld);
      out.set([_v.x, _v.y, _v.z], j * 3);
      center.add(_v); n++;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(out, 3));
    if (g.attributes.uv) {
      const uv = new Float32Array(tris.length * 2);
      tris.forEach((vi, j) => uv.set([g.attributes.uv.getX(vi), g.attributes.uv.getY(vi)], j * 2));
      geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    }
    pieces.push({ geo, material: m.material });
  });
  center.divideScalar(Math.max(1, n));
  for (const p of pieces) {
    p.geo.translate(-center.x, -center.y, -center.z);
    p.geo.computeVertexNormals();
    const mesh = new THREE.Mesh(p.geo, p.material);
    mesh.castShadow = true;
    group.add(mesh);
  }
  group.position.copy(center);
  // the limb folds away to its joint on the body
  top.scale.setScalar(1e-4);
  return { debris: group, joint: top.getWorldPosition(_c).clone(), jointBone: top.parent };
}
