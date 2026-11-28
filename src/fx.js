import * as THREE from "three";

const rand = (a, b) => a + Math.random() * (b - a);
const LANE_HALF = 2.4, LANE_END = -59.5, GUTTER_OUT = 3.5;

const UP = new THREE.Vector3(0, 1, 0);

// an irregular splatter: a few overlapping blobs and droplets, dark red with soft alpha
function splatTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d");
  const blob = (x, y, r, a) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(120,0,6,${a})`); gr.addColorStop(0.7, `rgba(80,0,4,${a})`); gr.addColorStop(1, "rgba(60,0,2,0)"); g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
  blob(64, 64, 40, 0.95);
  for (let i = 0; i < 9; i++) { const a = Math.random() * 6.28, d = 18 + Math.random() * 22; blob(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 8 + Math.random() * 14, 0.9); }
  for (let i = 0; i < 14; i++) { const a = Math.random() * 6.28, d = 40 + Math.random() * 20; blob(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 2 + Math.random() * 4, 0.9); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function floorY(x, z) {
  if (z < LANE_END) return -1.5;
  if (Math.abs(x) > LANE_HALF && Math.abs(x) < GUTTER_OUT && z > -0.2) return -0.5;
  return 0;
}

// ------------------------------------------------------------ particles (bone shards, blood, embers)
class Pool {
  constructor(scene, geo, mat, max, colored = false) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    if (colored) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    scene.add(this.mesh);
    this.max = max; this.items = [];
  }
  add(p) { if (this.items.length >= this.max) this.items.shift(); this.items.push(p); }
}

export class Fx {
  constructor(scene, camera, sfx) {
    this.scene = scene; this.camera = camera; this.sfx = sfx;
    const m4 = new THREE.Matrix4();
    this._m = m4; this._q = new THREE.Quaternion(); this._v = new THREE.Vector3(); this._s = new THREE.Vector3(); this._c = new THREE.Color();

    this.bones = new Pool(scene, new THREE.TetrahedronGeometry(0.05), new THREE.MeshStandardMaterial({ color: 0xeee6d2, roughness: 0.5 }), 260);
    this.blood = new Pool(scene, new THREE.IcosahedronGeometry(0.035, 0), new THREE.MeshStandardMaterial({ color: 0x5a0004, roughness: 0.15, metalness: 0.1 }), 500);
    this.glow = new Pool(scene, new THREE.IcosahedronGeometry(0.06, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), 400, true);
    this.smoke = new Pool(scene, new THREE.IcosahedronGeometry(0.18, 1), new THREE.MeshBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.35, depthWrite: false }), 120);

    // blood pools and splats: flat, glossy, they stay for the whole game
    const dm = new THREE.MeshStandardMaterial({ map: splatTexture(), color: 0xffffff, emissive: 0x220000, roughness: 0.25, transparent: true,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.decals = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), dm, 900);
    this.decals.count = 0; this.decals.frustumCulled = false; this.decals.receiveShadow = true;
    scene.add(this.decals);
    this.decalList = [];
    const sm = new THREE.MeshBasicMaterial({ color: 0x050302, transparent: true, opacity: 0.8, polygonOffset: true, polygonOffsetFactor: -1, depthWrite: false });
    this.scorch = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 12).rotateX(-Math.PI / 2), sm, 120);
    this.scorch.count = 0; this.scorch.frustumCulled = false; scene.add(this.scorch);

    this.debris = [];
    this.shake = 0;
    this.flash = 0;
    this.aberr = 0;
    this.labels = [];
    this.layer = document.getElementById("labels");
  }

  // ------------------------------------------------------------ spawners
  bonesBurst(pos, n, power = 4) {
    for (let i = 0; i < n; i++) this.bones.add({ p: pos.clone(), v: new THREE.Vector3(rand(-1, 1), rand(0.4, 1.4), rand(-1, 1)).multiplyScalar(power), r: new THREE.Euler(rand(0, 6), rand(0, 6), 0), w: rand(5, 15), life: rand(5, 8), s: rand(0.5, 1.4) });
  }
  bloodBurst(pos, n, power = 4, dir = null) {
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(0.2, 1.3), rand(-1, 1)).multiplyScalar(power);
      if (dir) v.addScaledVector(dir, rand(0.3, 1));
      this.blood.add({ p: pos.clone(), v, life: 3, s: rand(0.5, 1.5) });
    }
  }
  embers(pos, color, n = 2) {
    for (let i = 0; i < n; i++) this.glow.add({ p: pos.clone().add(new THREE.Vector3(rand(-0.3, 0.3), rand(-0.2, 0.3), rand(-0.3, 0.3))), v: new THREE.Vector3(rand(-0.4, 0.4), rand(0.5, 1.8), rand(-0.4, 0.4)), life: rand(0.4, 0.9), max: 0.9, c: color, s: rand(0.5, 1.2) });
  }
  smokePuff(pos, n = 1) {
    for (let i = 0; i < n; i++) this.smoke.add({ p: pos.clone().add(new THREE.Vector3(rand(-0.2, 0.2), 0, rand(-0.2, 0.2))), v: new THREE.Vector3(rand(-0.2, 0.2), rand(0.6, 1.2), rand(-0.2, 0.2)), life: rand(1.5, 2.5), max: 2.5, s: rand(0.6, 1.2) });
  }
  splat(x, z, size, grow = 0) {
    const y = floorY(x, z);
    if (y < -1) return;
    if (this.decalList.length >= 900) this.decalList.shift();
    this.decalList.push({ x, y: y + 0.004 + this.decalList.length * 0.000002, z, s: grow ? size * 0.2 : size, target: size, grow, sx: rand(0.7, 1.3), rot: rand(0, 6.28) });
  }
  scorchMark(x, z, size) {
    const i = this.scorch.count % 120;
    this._m.compose(this._v.set(x, floorY(x, z) + 0.006, z), this._q.setFromEuler(new THREE.Euler(0, rand(0, 6), 0)), this._s.set(size, 1, size * rand(0.7, 1.2)));
    this.scorch.setMatrixAt(i, this._m); this.scorch.count = Math.min(120, this.scorch.count + 1); this.scorch.instanceMatrix.needsUpdate = true;
  }

  // a limb leaves the body
  detach(part, vel, bloodColorPos) {
    const wp = new THREE.Vector3(); part.getWorldPosition(wp);
    this.scene.attach(part);
    // stump: a red, wet end with a bone sticking out
    const stump = new THREE.Group();
    const flesh = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshStandardMaterial({ color: 0x6a0008, roughness: 0.2 }));
    const bone = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.12, 6), new THREE.MeshStandardMaterial({ color: 0xeee6d2 }));
    bone.position.y = 0.05; stump.add(flesh, bone);
    part.add(stump);
    this.debris.push({ o: part, v: vel.clone(), w: new THREE.Vector3(rand(-12, 12), rand(-12, 12), rand(-12, 12)), t: 0, rest: false });
    this.bloodBurst(wp, 18, 3.5, vel.clone().multiplyScalar(0.2));
    return stump;
  }
  clearDebris() {
    for (const d of this.debris) d.o.removeFromParent();
    this.debris = [];
  }
  clearAll() {
    this.clearDebris();
    this.decalList = []; this.decals.count = 0; this.scorch.count = 0;
    for (const p of [this.bones, this.blood, this.glow, this.smoke]) p.items = [];
  }

  // ------------------------------------------------------------ text over the world
  float(pos, text, cls = "crack") {
    if (cls.startsWith("crack") && this.labels.filter((l) => l.crack).length >= 4) return;
    // speech bubbles and name tags over heads: two on screen at once is plenty
    if ((cls === "bubble" || cls === "tag") && this.labels.filter((l) => l.cls === cls).length >= 2) return;
    pos = pos.clone(); pos.x += rand(-0.35, 0.35); pos.y += rand(-0.1, 0.4);
    const el = document.createElement("div");
    el.className = "float " + cls; el.textContent = text;
    this.layer.appendChild(el);
    this.labels.push({ el, p: pos.clone(), t: 0, life: cls === "bubble" ? 1.9 : 1.3, rise: cls === "bubble" ? 0.15 : 0.9, crack: cls.startsWith("crack"), cls });
  }

  // ------------------------------------------------------------ update
  update(dt, ball) {
    const g = -9.8;
    const step = (pool, fn) => {
      const items = pool.items;
      for (let i = items.length - 1; i >= 0; i--) { const p = items[i]; p.life -= dt; if (p.life <= 0) { items.splice(i, 1); continue; } fn(p); }
      pool.mesh.count = items.length;
      items.forEach((p, i) => {
        this._q.setFromEuler(p.r || new THREE.Euler());
        const s = p.s * (p.max ? Math.max(0.05, p.life / p.max) : 1);
        this._m.compose(p.p, this._q, this._s.set(s, s, s));
        pool.mesh.setMatrixAt(i, this._m);
        if (p.c !== undefined && pool.mesh.instanceColor) { this._c.setHex(p.c); pool.mesh.setColorAt(i, this._c); }
      });
      pool.mesh.instanceMatrix.needsUpdate = true;
      if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
    };
    step(this.bones, (p) => {
      p.v.y += g * dt; p.p.addScaledVector(p.v, dt);
      const fy = floorY(p.p.x, p.p.z) + 0.02;
      if (p.p.y < fy) { p.p.y = fy; p.v.y *= -0.35; p.v.x *= 0.6; p.v.z *= 0.6; p.w *= 0.5; }
      p.r.x += p.w * dt; p.r.y += p.w * 0.7 * dt;
    });
    step(this.blood, (p) => {
      p.v.y += g * dt; p.p.addScaledVector(p.v, dt);
      if (p.p.y < floorY(p.p.x, p.p.z)) { if (Math.random() < 0.3) this.splat(p.p.x, p.p.z, rand(0.08, 0.22) * p.s); p.life = 0; }
    });
    step(this.glow, (p) => { p.p.addScaledVector(p.v, dt); });
    step(this.smoke, (p) => { p.p.addScaledVector(p.v, dt); p.s += dt * 0.6; });

    // debris limbs
    for (const d of this.debris) {
      if (d.rest) continue;
      d.t += dt;
      d.v.y += g * dt;
      d.o.position.addScaledVector(d.v, dt);
      d.o.rotation.x += d.w.x * dt; d.o.rotation.y += d.w.y * dt; d.o.rotation.z += d.w.z * dt;
      const fy = floorY(d.o.position.x, d.o.position.z) + 0.07;
      if (d.o.position.y < fy) {
        d.o.position.y = fy; d.v.y *= -0.3; d.v.x *= 0.6; d.v.z *= 0.6; d.w.multiplyScalar(0.5);
        if (d.v.length() > 1.5) { this.splat(d.o.position.x, d.o.position.z, rand(0.15, 0.3)); this.sfx.splat(0.4, d.o.position.x / 3); }
        if (d.v.length() < 0.3) { d.rest = true; this.splat(d.o.position.x, d.o.position.z, rand(0.3, 0.5), 1); }
      }
      if (d.t < 0.8 && Math.random() < 0.6) this.blood.add({ p: d.o.position.clone(), v: new THREE.Vector3(rand(-0.5, 0.5), rand(0, 1), rand(-0.5, 0.5)), life: 2, s: rand(0.4, 1) });
      if (ball && ball.state === "roll") {
        const dx = d.o.position.x - ball.x, dz = d.o.position.z - ball.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.65 && dist > 0) { d.rest = false; d.v.set(dx / dist * 5 + ball.vx * 0.5, 2, dz / dist * 5 + ball.vz * 0.5); }
      }
    }

    // pools grow, splats are static
    this.decals.count = this.decalList.length;
    this.decalList.forEach((d, i) => {
      if (d.grow && d.s < d.target) d.s = Math.min(d.target, d.s + dt * d.target * 0.35);
      this._m.compose(this._v.set(d.x, d.y, d.z), this._q.setFromAxisAngle(UP, d.rot), this._s.set(d.s * d.sx, 1, d.s));
      this.decals.setMatrixAt(i, this._m);
    });
    this.decals.instanceMatrix.needsUpdate = true;

    // floating labels
    const w = window.innerWidth, h = window.innerHeight;
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const L = this.labels[i];
      L.t += dt;
      if (L.t > L.life) { L.el.remove(); this.labels.splice(i, 1); continue; }
      this._v.copy(L.p); this._v.y += L.t * L.rise;
      this._v.project(this.camera);
      if (this._v.z > 1) { L.el.style.opacity = 0; continue; }
      L.el.style.transform = `translate(${(this._v.x * 0.5 + 0.5) * w}px, ${(-this._v.y * 0.5 + 0.5) * h}px) translate(-50%, -100%)`;
      L.el.style.opacity = Math.min(1, (L.life - L.t) * 3);
    }
    this.shake = Math.max(0, this.shake - dt * 2.5);
    this.flash = Math.max(0, this.flash - dt * 2.2);
    this.aberr = Math.max(0, this.aberr - dt * 3);
  }
}

// ------------------------------------------------------------ the "sick" screen filter
export const SickShader = {
  uniforms: {
    tDiffuse: { value: null }, time: { value: 0 }, grain: { value: 0.07 }, aberr: { value: 0.0015 },
    flash: { value: 0 }, wobble: { value: 0 }, vig: { value: 1.15 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time, grain, aberr, flash, wobble, vig; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      uv += vec2(sin(uv.y*9.0 + time*2.1), cos(uv.x*7.0 + time*1.6)) * 0.004 * wobble;
      vec2 d = uv - 0.5; float r = length(d);
      float ab = aberr * (0.4 + r * 2.5);
      vec3 col = vec3(texture2D(tDiffuse, uv + d*ab).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - d*ab).b);
      col *= smoothstep(0.95, 0.25, r * vig);
      col = mix(col, col * vec3(1.6, 0.25, 0.25) + vec3(0.18, 0.0, 0.0), flash);
      col += (hash(uv * 512.0 + fract(time * 7.0)) - 0.5) * grain;
      col *= 0.965 + 0.035 * sin(uv.y * 900.0 + time * 4.0);
      gl_FragColor = vec4(col, 1.0);
    }`,
};
