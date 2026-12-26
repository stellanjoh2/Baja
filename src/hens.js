// Hens that peck about on the road by the mission church, panic when a truck comes, and fly off in a cloud of feathers.
// No physics: a truck can never touch one. Not wired into the game yet. To do that:
//
//   const hens = new RoadsideHens({ scene, model: gltf, getGroundHeight, isSafe, onSound })
//   hens.populateArea({ x: MISSION.x, z: MISSION.z, radius }, roadPoints, 3)
//   hens.update(dt, camera.position, trucks)   // trucks: [{ position, velocity }]
//
// gltf is /models/hen.glb (made by scripts/hen_blender.py), roadPoints is [{ x, z }] along the middle of the road
// about every 2 m, and isSafe(x, z) is false on the road and inside buildings. radius has to reach the road.
// Metres, Y up. Hens face +Z.
import * as THREE from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export const HEN_DEFAULTS = {
  flockSize: [3, 6],        // min, max hens per flock
  flockRadius: 3.5,         // area they wander and peck in
  onRoad: true,             // flocks may stand, peck and wander on the road; they still escape to isSafe ground
  scale: 1.1,               // overall size (1.1 = 0.66 m tall)
  scaleJitter: 0.14,        // +/- per hen
  detectionRadius: 8,       // trigger distance for a slow vehicle
  reactionTime: 0.55,       // extra trigger distance = vehicle speed * this (seconds)
  minVehicleSpeed: 1.5,     // slower vehicles are ignored
  laneWidth: 14,            // ignore vehicles that will pass farther away than this
  vehicleClearance: 2.4,    // hens keep this far from a passing vehicle's centre line
  reactionDelay: [0.03, 0.4],
  walkSpeed: 0.55,
  flightSpeed: 7.5,
  flightHeight: [1.1, 2.3],
  escapeDistance: [6, 11],
  maxRoadDistance: 6,       // never farther than this from the road centre (keeps them in front of buildings)
  cameraShare: 0.55,        // share of hens that escape towards the camera (0 = none)
  cameraPull: 0.9,          // how strongly those hens veer towards it
  calmDelay: [0.7, 2],      // wait after danger before going back
  animationSpeed: 1,
  activeRadius: 130,        // no AI, animation or drawing beyond this
  fullRateRadius: 30,       // animated every frame inside this
  farAnimationFps: 12,      // animation rate between the two
  featherBurst: [5, 7],     // feathers shot up at take-off, per hen
  featherHeight: [1.6, 3.4], // metres they shoot up before drifting down
  maxParticles: 320,        // per type (dust, feathers)
};

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (r) => (Array.isArray(r) ? rand(r[0], r[1]) : r);
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const turn = (a, b, k, dt) => {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * (1 - Math.exp(-k * dt));
};
const AMBIENT = new Set(['idle', 'peck', 'walk']);
const ESCAPING = new Set(['panic', 'takeoff', 'flight']);

export class RoadsideHens {
  /**
   * @param {object} o
   * @param {THREE.Scene} o.scene
   * @param {{scene:THREE.Object3D, animations:THREE.AnimationClip[]}} o.model  a loaded GLTF fits
   * @param {(x:number,z:number)=>number}  [o.getGroundHeight]
   * @param {(x:number,z:number)=>boolean} [o.isSafe]   false on road, water, rocks...
   * @param {(type:string, position:THREE.Vector3)=>void} [o.onSound]  'cluck' | 'startled' | 'flap'
   * @param {object} [o.config]  overrides for HEN_DEFAULTS; can be changed live on .config
   */
  constructor({ scene, model, getGroundHeight = () => 0, isSafe = () => true, onSound = () => {}, config = {} }) {
    this.scene = scene;
    this.model = model;
    this.ground = getGroundHeight;
    this.isSafe = isSafe;
    this.onSound = onSound;
    this.config = { ...HEN_DEFAULTS, ...config };
    this.hens = [];
    this.clips = {};
    for (const c of model.animations) this.clips[c.name.toLowerCase()] = c;
    for (const n of ['idle', 'peck', 'walk', 'alert', 'panic', 'takeoff', 'flight', 'landing'])
      if (!this.clips[n]) console.warn(`RoadsideHens: model has no "${n}" clip`);
    this.fx = new HenParticles(scene, this.config.maxParticles);
  }

  /** Spawn one flock around a point: the road centre, or the roadside with config.onRoad = false. */
  addFlock(x, z, count = Math.round(pick(this.config.flockSize))) {
    const near = this.config.onRoad && this._nearestRoad(x, z);
    if (near) { x = near.x; z = near.z; }      // always snap to the road
    for (let i = 0; i < count; i++) {
      const p = this._spot(x, z);
      this.hens.push(this._makeHen(x, z, p.x, p.z));
    }
  }

  /**
   * Put flocks only on the stretch of road near a landmark, such as the church.
   * @param {{x:number,z:number,radius:number}} area
   * @param {{x:number,z:number}[]} roadPoints  points along the road centre, any spacing
   * @param {number} flocks
   */
  populateArea(area, roadPoints, flocks = 3) {
    this.area = area;
    this.road = roadPoints;
    const near = roadPoints.filter((p) => Math.hypot(p.x - area.x, p.z - area.z) < area.radius - this.config.flockRadius);
    if (!near.length) { console.warn('RoadsideHens: no road points inside the area'); return; }
    const n = Math.min(flocks, near.length);
    for (let i = 0; i < n; i++) { const p = near[Math.floor((i + 0.5) * near.length / n)]; this.addFlock(p.x, p.z); }
  }

  // Nearest road point, or null when no road was given.
  _nearestRoad(x, z) {
    let best = null, bd = Infinity;
    for (const p of this.road || []) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = p; } }
    return best;
  }

  _spot(cx, cz) {
    let x = cx, z = cz;
    for (let i = 0; i < 16; i++) {
      const a = rand(0, Math.PI * 2), r = Math.sqrt(Math.random()) * this.config.flockRadius;
      x = cx + Math.cos(a) * r; z = cz + Math.sin(a) * r;
      if (this.config.onRoad || this.isSafe(x, z)) break;
    }
    return { x, z };
  }

  _makeHen(homeX, homeZ, x, z) {
    const c = this.config;
    const root = cloneSkinned(this.model.scene);   // geometry, materials and textures stay shared
    const size = c.scale * (1 + rand(-c.scaleJitter, c.scaleJitter));
    root.scale.multiplyScalar(size);
    this.scene.add(root);
    const mixer = new THREE.AnimationMixer(root);
    const actions = {};
    for (const n in this.clips) actions[n] = mixer.clipAction(this.clips[n]);
    const bone = (n) => root.getObjectByName(n) || null;
    const h = {
      root, mixer, actions, size, current: null, state: '', t: 0, dur: 0,
      home: { x: homeX, z: homeZ }, pos: new THREE.Vector3(x, this.ground(x, z), z), lift: 0,
      yaw: rand(-Math.PI, Math.PI), vel: new THREE.Vector2(), dir: new THREE.Vector2(0, 1),
      target: { x, z }, pace: rand(0.85, 1.2), nerve: Math.random(), phase: rand(0, 10),
      flown: 0, range: 0, height: 1, away: false, threat: null, animDebt: Math.random() * 0.08, puff: 0,
      comb: bone('Comb'), wattles: bone('Wattles'), head: bone('Head'), wob: 0, wobV: 0, lastHead: 0,
      nextCluck: rand(1, 9),
    };
    this._ambient(h);
    h.dur *= Math.random();
    return h;
  }

  _play(h, name, { fade = 0.15, once = false, speed = 1 } = {}) {
    const next = h.actions[name];
    if (!next) return;
    next.timeScale = speed * h.pace * this.config.animationSpeed;
    if (h.current === next && !once) return;
    next.reset();
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    if (!once) next.time = Math.random() * next.getClip().duration;
    if (h.current && h.current !== next) { h.current.fadeOut(fade); next.fadeIn(fade); }
    next.play();
    h.current = next;
  }

  _set(h, state, dur) { h.state = state; h.t = 0; h.dur = dur; }

  _ambient(h) {
    const r = Math.random();
    if (h.away || r < 0.3) {
      h.target = this._spot(h.home.x, h.home.z);
      this._set(h, 'walk', 40);
      this._play(h, 'walk', { speed: h.away ? 2.2 : 1 });
    } else if (r < 0.75) {
      this._set(h, 'peck', rand(1.5, 4.5));
      this._play(h, 'peck', { fade: 0.25 });
    } else {
      this._set(h, 'idle', rand(1, 3.5));
      this._play(h, 'idle', { fade: 0.25 });
    }
  }

  // Most urgent vehicle for this hen, as seen in the vehicle's own frame.
  _findThreat(h, vehicles) {
    const c = this.config;
    let best = null;
    for (const v of vehicles) {
      const speed = Math.hypot(v.velocity.x, v.velocity.z);
      if (speed < c.minVehicleSpeed) continue;
      const dx = h.pos.x - v.position.x, dz = h.pos.z - v.position.z;
      const reach = c.detectionRadius + speed * c.reactionTime;
      if (dx * dx + dz * dz > reach * reach) continue;
      const fx = v.velocity.x / speed, fz = v.velocity.z / speed;
      const along = dx * fx + dz * fz;             // > 0: hen is ahead
      const lat = dx * -fz + dz * fx;              // signed side offset
      if (along < -3 || Math.abs(lat) > c.laneWidth) continue;
      const eta = Math.max(0, along) / speed;
      if (!best || eta < best.eta) best = { fx, fz, along, lat, eta, speed };
    }
    return best;
  }

  // Score headings on both sides of the vehicle; prefer safe ground and not crossing its path.
  _chooseEscape(h, th) {
    const cx = this.camera.x - h.pos.x, cz = this.camera.z - h.pos.z, cd = Math.hypot(cx, cz) || 1;
    const pull = Math.random() < this.config.cameraShare ? this.config.cameraPull : 0;
    const range = pick(this.config.escapeDistance);
    let best = -Infinity;
    for (const side of [1, -1]) for (const deg of [35, 55, 75, 95]) {
      const a = side * THREE.MathUtils.degToRad(deg + rand(-10, 10));
      const s = Math.sin(a), k = Math.cos(a);
      let x = th.fx * k - th.fz * s, z = th.fz * k + th.fx * s;
      if (pull) {
        x += cx / cd * pull; z += cz / cd * pull;
        const out = (x * -th.fz + z * th.fx) * side;         // always keep moving out of the lane
        if (out < 0.55) { x += -th.fz * side * (0.55 - out); z += th.fx * side * (0.55 - out); }
        const l = Math.hypot(x, z); x /= l; z /= l;
      }
      let safe = 0;
      for (let i = 1; i <= 4; i++) if (this.isSafe(h.pos.x + x * range * i / 4, h.pos.z + z * range * i / 4)) safe += i === 4 ? 2 : 1;
      const keep = side === Math.sign(th.lat) ? Math.min(1, Math.abs(th.lat) / 1.5) * 4 : 0;
      const score = safe + keep + Math.random() * 1.2 + (pull ? (x * cx + z * cz) / cd * 2.5 : 0);
      if (score > best) { best = score; h.dir.set(x, z); }
    }
    h.range = range; h.flown = 0;
    h.height = pick(this.config.flightHeight) + (pull ? 0.35 : 0);
  }

  _startle(h, th) {
    this._chooseEscape(h, th);
    h.away = true;
    const [a, b] = this.config.reactionDelay;
    const delay = Math.min(a + (b - a) * h.nerve * rand(0.7, 1.3), Math.max(0, th.eta - 0.45));
    this._set(h, 'alert', delay);
    this._play(h, 'alert', { fade: 0.05, once: true, speed: 1.3 });
    if (Math.random() < 0.7) this.onSound('startled', h.pos);
  }

  _takeoff(h) {
    this._set(h, 'takeoff', 0.28);
    this._play(h, 'takeoff', { fade: 0.05, once: true, speed: 1.2 });
    this.fx.dust(h.pos, h.size, 5);
    this.fx.burst(h.pos, h.size, Math.round(pick(this.config.featherBurst)), this.config.featherHeight);
    this.onSound('flap', h.pos);
  }

  /**
   * Call once per frame.
   * @param {number} dt seconds
   * @param {THREE.Vector3} focus  camera position: distance LOD, and where the bold hens fly
   * @param {{position:THREE.Vector3, velocity:THREE.Vector3}[]} vehicles
   */
  update(dt, focus, vehicles) {
    dt = Math.min(dt, 0.05);
    this.camera = focus;
    const c = this.config;
    for (const h of this.hens) {
      const dist = Math.hypot(h.pos.x - focus.x, h.pos.z - focus.z);
      if (dist > c.activeRadius) {
        if (h.root.visible) { h.root.visible = false; this._goHome(h); }
        continue;
      }
      h.root.visible = true;
      this._think(h, dt, vehicles);
      this._apply(h, dt);
      h.animDebt += dt;
      if (dist < c.fullRateRadius || h.animDebt >= 1 / c.farAnimationFps) {
        h.mixer.update(h.animDebt);
        this._wobble(h, h.animDebt);
        h.animDebt = 0;
      }
    }
    this.fx.update(dt);
  }

  _goHome(h) {
    const p = this._spot(h.home.x, h.home.z);
    h.pos.set(p.x, this.ground(p.x, p.z), p.z);
    h.vel.set(0, 0); h.lift = 0; h.away = false;
    this._ambient(h);
  }

  _think(h, dt, vehicles) {
    const c = this.config;
    h.t += dt;
    const th = h.threat = this._findThreat(h, vehicles);
    const grounded = AMBIENT.has(h.state) || h.state === 'landing' || h.state === 'calm';
    if (th && grounded && th.along > -1) this._startle(h, th);

    let want = 0, dirX = h.dir.x, dirZ = h.dir.y, accel = 8;
    const fly = c.flightSpeed * h.pace;

    switch (h.state) {
      case 'idle': case 'peck':
        h.nextCluck -= dt;
        if (h.nextCluck < 0) { h.nextCluck = rand(4, 14); this.onSound('cluck', h.pos); }
        if (h.t > h.dur) this._ambient(h);
        break;
      case 'walk': {
        const dx = h.target.x - h.pos.x, dz = h.target.z - h.pos.z, d = Math.hypot(dx, dz);
        if (d < 0.2 || h.t > h.dur) { h.away = false; this._ambient(h); break; }
        dirX = dx / d; dirZ = dz / d;
        want = c.walkSpeed * h.pace * (h.away ? 3 : 1);
        break;
      }
      case 'alert':
        if (h.t >= h.dur) {
          // Little time left: skip the comedy and jump.
          if (!th || th.eta > 0.6) {
            this._set(h, 'panic', rand(0.15, 0.45));
            this._play(h, 'panic', { fade: 0.06, speed: 1.2 });
            this.fx.dust(h.pos, h.size, 3);
          } else this._takeoff(h);
        }
        break;
      case 'panic':
        want = fly * 0.35;
        h.puff -= dt;
        if (h.puff < 0) { h.puff = 0.12; this.fx.dust(h.pos, h.size, 1); }
        if (h.t > h.dur || (th && th.eta < 0.35)) this._takeoff(h);
        break;
      case 'takeoff':
        want = fly * 0.8; accel = 12;
        h.lift = damp(h.lift, h.height * 0.6, 7, dt);
        if (h.t > h.dur) { this._set(h, 'flight', 12); this._play(h, 'flight', { fade: 0.08, speed: rand(0.9, 1.25) }); }
        break;
      case 'flight': {
        want = fly;
        h.flown += h.vel.length() * dt;
        if (th && th.along > 0 && h.range - h.flown < 4) h.range += 4 * dt * h.pace + h.vel.length() * dt;
        const left = h.range - h.flown;
        const w = Math.sin(h.t * 5 + h.phase) * 0.35;       // drunken swerve
        dirX = h.dir.x * Math.cos(w) - h.dir.y * Math.sin(w);
        dirZ = h.dir.y * Math.cos(w) + h.dir.x * Math.sin(w);
        const ax = h.pos.x - this.camera.x, az = h.pos.z - this.camera.z, ad = Math.hypot(ax, az);
        if (ad < 2.2 && ad > 0.01) { dirX += ax / ad * (2.2 - ad) * 1.5; dirZ += az / ad * (2.2 - ad) * 1.5; }  // near miss, never through the lens
        const y = h.height * Math.min(1, Math.max(0, left) / 3.5) + Math.sin(h.t * 11 + h.phase) * 0.14;
        h.lift = Math.max(0, damp(h.lift, y, 6, dt));
        if (Math.random() < dt * 1.2) this.fx.feathers(h.pos, h.size, 1, h.lift);
        if (left <= 0 || h.t > h.dur) {
          this._set(h, 'landing', 0.7);
          this._play(h, 'landing', { fade: 0.08, once: true });
          h.fall = h.lift;
          this.fx.dust(h.pos, h.size, 3);
        }
        break;
      }
      case 'landing': {
        const k = Math.min(1, h.t / 0.12);
        const b = Math.max(0, Math.sin(Math.min(1, Math.max(0, h.t - 0.12) / 0.3) * Math.PI)) * 0.16;
        h.lift = h.fall * (1 - k) + b;
        accel = 5;
        if (h.t > h.dur) { h.lift = 0; this._set(h, 'calm', pick(c.calmDelay)); this._play(h, 'idle', { fade: 0.2, speed: 1.5 }); }
        break;
      }
      case 'calm':
        if (h.t > h.dur) this._ambient(h);
        break;
    }

    h.vel.x = damp(h.vel.x, dirX * want, accel, dt);
    h.vel.y = damp(h.vel.y, dirZ * want, accel, dt);

    // Guarantee: be outside the vehicle's lane by the time it arrives.
    if (th && th.along > -3) {
      const clear = c.vehicleClearance, gap = clear - Math.abs(th.lat);
      const need = gap / Math.max(0.05, th.eta - 0.1);     // sideways speed required to be clear in time
      if (gap > 0 && th.eta < 0.9 && (need > 5.5 || ESCAPING.has(h.state) && h.state !== 'panic')) {
        const hs = h.dir.x * -th.fz + h.dir.y * th.fx;
        const side = Math.abs(th.lat) > 0.3 ? Math.sign(th.lat) : (Math.sign(hs) || 1);
        const nx = -th.fz * side, nz = th.fx * side;
        const have = h.vel.x * nx + h.vel.y * nz;
        if (have < need) { const add = Math.min(need, 30) - have; h.vel.x += nx * add; h.vel.y += nz * add; }
        if (hs * side < 0) h.dir.set(nx, nz);
        if (!ESCAPING.has(h.state)) this._takeoff(h);
      }
    }
    h.pos.x += h.vel.x * dt;
    h.pos.z += h.vel.y * dt;
    const rp = h.away && this._nearestRoad(h.pos.x, h.pos.z);
    if (rp) {                                   // slide along the verge instead of flying off behind things
      const ox = h.pos.x - rp.x, oz = h.pos.z - rp.z, od = Math.hypot(ox, oz), max = c.maxRoadDistance;
      if (od > max - 1.2) {
        const nx = ox / od, nz = oz / od;
        const o = h.dir.x * nx + h.dir.y * nz;
        if (o > 0) { h.dir.x -= nx * o; h.dir.y -= nz * o; const l = h.dir.length(); if (l > 0.1) h.dir.divideScalar(l); else h.range = Math.min(h.range, h.flown + 1); }
        const vo = h.vel.x * nx + h.vel.y * nz;
        if (vo > 0) { const k = Math.min(1, (od - max + 1.2) / 1.2); h.vel.x -= nx * vo * k; h.vel.y -= nz * vo * k; }
        if (od > max) { h.pos.x = rp.x + nx * max; h.pos.z = rp.z + nz * max; }
      }
    }
    h.pos.y = this.ground(h.pos.x, h.pos.z);
    if (h.vel.lengthSq() > 0.02) h.yaw = turn(h.yaw, Math.atan2(h.vel.x, h.vel.y), h.lift > 0.1 ? 9 : 6, dt);
  }

  _apply(h, dt) {
    h.root.position.set(h.pos.x, h.pos.y + h.lift, h.pos.z);
    h.root.rotation.set(0, h.yaw, h.state === 'flight' ? Math.sin(h.t * 8 + h.phase) * 0.22 : 0);
  }

  // Cheap spring so the comb and wattles lag behind the head.
  _wobble(h, dt) {
    if (!h.head || !(h.comb || h.wattles)) return;
    const a = h.head.quaternion.x * 2 + h.lift * 0.4;
    h.wobV += (a - h.lastHead) * 9; h.lastHead = a;
    h.wobV += (-h.wob * 260 - h.wobV * 9) * Math.min(dt, 0.03);
    h.wob = THREE.MathUtils.clamp(h.wob + h.wobV * Math.min(dt, 0.03), -0.6, 0.6);
    if (h.comb) { h.combRest ??= h.comb.quaternion.clone(); h.comb.quaternion.copy(h.combRest).multiply(_q.setFromAxisAngle(_x, -h.wob)); }
    if (h.wattles) { h.watRest ??= h.wattles.quaternion.clone(); h.wattles.quaternion.copy(h.watRest).multiply(_q.setFromAxisAngle(_x, h.wob * 1.4)); }
  }

  dispose() {
    for (const h of this.hens) {
      h.mixer.stopAllAction(); h.mixer.uncacheRoot(h.root); this.scene.remove(h.root);
      h.root.traverse((o) => o.isSkinnedMesh && o.skeleton.dispose());
    }
    this.hens.length = 0;
    this.fx.dispose();
  }
}
const _q = new THREE.Quaternion(), _x = new THREE.Vector3(1, 0, 0);

// Two pooled InstancedMeshes: two draw calls for every flock together.
class HenParticles {
  constructor(scene, max) {
    this.scene = scene;
    const make = (geo, color) => {
      const m = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.35, side: THREE.DoubleSide }), max);
      m.frustumCulled = false; m.count = 0; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(m);
      return { mesh: m, live: [], max };
    };
    this.d = make(new THREE.IcosahedronGeometry(1, 1), 0xe6bd88);
    const f = new THREE.CircleGeometry(1, 5); f.scale(0.4, 1, 1);
    this.f = make(f, 0xfffaf0);
  }
  _add(pool, p) { if (pool.live.length < pool.max) pool.live.push(p); }
  dust(o, s, n) {
    for (let i = 0; i < n; i++) this._add(this.d, { x: o.x + rand(-.15, .15), y: o.y + 0.05, z: o.z + rand(-.15, .15),
      vx: rand(-1, 1), vy: rand(.4, 1.1), vz: rand(-1, 1), t: 0, life: rand(.35, .7), size: rand(.05, .11) * s, r: rand(0, 6) });
  }
  feathers(o, s, n, lift = 0.3) {
    for (let i = 0; i < n; i++) this._add(this.f, { x: o.x + rand(-.15, .15), y: o.y + lift + 0.2, z: o.z + rand(-.15, .15), floor: o.y,
      vx: rand(-1, 1), vy: rand(.6, 1.8), vz: rand(-1, 1), t: 0, life: rand(1.4, 2.8), size: rand(.05, .085) * s, r: rand(0, 6) });
  }
  // Near-vertical plume: fast up, then a slow drifting fall.
  burst(o, s, n, height) {
    for (let i = 0; i < n; i++) this._add(this.f, { x: o.x + rand(-.2, .2), y: o.y + rand(.2, .5), z: o.z + rand(-.2, .2), floor: o.y,
      vx: rand(-.7, .7), vy: pick(height) * 2.9, vz: rand(-.7, .7), t: 0, life: rand(2.6, 4.2), size: rand(.065, .115) * s, r: rand(0, 6) });
  }
  update(dt) {
    for (const [pool, feather] of [[this.d, false], [this.f, true]]) {
      let n = 0;
      for (const p of pool.live) {
        p.t += dt;
        if (p.t > p.life) continue;
        const drag = Math.exp(-(feather ? 2.2 : 4) * dt);
        p.vx *= drag; p.vz *= drag;
        p.vy = feather ? damp(p.vy, -0.45, 2.5, dt) : p.vy * drag;
        p.x += (p.vx + (feather ? Math.sin(p.t * 4 + p.r) * 0.35 : 0)) * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (feather) p.y = Math.max(p.y, p.floor + 0.02);
        const k = p.t / p.life;
        const s = p.size * (feather ? Math.min(1, (1 - k) * 4) : Math.sin(Math.PI * Math.min(1, k * 0.8 + 0.2)) * 1.4);
        _e.set(feather ? Math.sin(p.t * 3 + p.r) + 1.2 : p.r, p.r + p.t, feather ? Math.cos(p.t * 2.3) : 0);
        _m.compose(_v.set(p.x, p.y, p.z), _q.setFromEuler(_e), _s.setScalar(s));
        pool.mesh.setMatrixAt(n, _m);
        pool.live[n++] = p;
      }
      pool.live.length = n;
      pool.mesh.count = n;
      pool.mesh.instanceMatrix.needsUpdate = true;
    }
  }
  dispose() { for (const p of [this.d, this.f]) { this.scene.remove(p.mesh); p.mesh.geometry.dispose(); p.mesh.material.dispose(); p.mesh.dispose(); } }
}
const _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler();
