// Hens that peck about on the road by the mission church, panic when a truck comes, and fly off in a cloud of feathers.
// No physics: a truck can never touch one (scripts/hens.test.mjs). churchHens.js puts them in the game.
// The model is /models/hen.glb, made by scripts/hen_blender.py. It holds two hens on one skeleton: HenStand with her
// wings folded and HenFly with them open. Only one is shown at a time.
// Metres, Y up. Hens face +Z.
import * as THREE from 'three/webgpu';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export const HEN_DEFAULTS = {
  flockSize: [3, 6],        // min, max hens per flock
  flockRadius: 3.5,         // area they wander and peck in
  onRoad: true,             // flocks may stand, peck and wander on the road; they still escape to isSafe ground
  scale: 2.31,              // overall size (2.31 = 1.4 m tall)
  scaleJitter: 0.14,        // +/- per hen
  detectionRadius: 8,       // trigger distance for a slow vehicle
  reactionTime: 0.55,       // extra trigger distance = vehicle speed * this (seconds)
  minVehicleSpeed: 1.5,     // slower vehicles are ignored
  laneWidth: 14,            // ignore vehicles that will pass farther away than this
  vehicleClearance: 2.4,    // hens keep this far from a passing vehicle's centre line
  reactionDelay: [0.03, 0.4],
  climbTime: 1.1,           // in the air already: climb over the next vehicle this long before it arrives (seconds)
  climbWidth: 4,            // and only if it will pass closer than this
  clearHeight: [3, 3.5],    // metres, clear above a truck, which is 2 m tall
  spacing: 1.27,            // metres between the middles of two hens, about one hen's length
  wingSpacing: 1.65,        // the same in the air, with wings out
  walkSpeed: 1.04,
  flightSpeed: 7.5,
  turnSpeed: [4.5, 9],       // fastest turn, on a stroll and when frightened (radians a second)
  turnEase: 60,             // how fast a turn gets going (radians a second, per second)
  flightHeight: [1.1, 2.3],
  escapeDistance: [6, 11],
  maxRoadDistance: 6,       // never farther than this from the road centre (keeps them in front of buildings)
  cameraShare: 0.55,        // share of hens that escape towards the camera (0 = none)
  cameraPull: 0.9,          // how strongly those hens veer towards it
  calmDelay: [0.7, 2],      // wait after danger before going back
  animationSpeed: 1,
  activeRadius: 130,        // no AI, animation or drawing beyond this
  fullRateRadius: 30,       // animated every frame inside this
  farAnimationFps: 12,      // animation rate between the two, but never for a hen flapping: its wings beat faster than this can show
  featherBurst: [3, 5],     // feathers shot up at take-off, per hen
  featherHeight: [1.6, 3.4], // metres they shoot up before drifting down
  maxFeathers: 320,
};

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (r) => (Array.isArray(r) ? rand(r[0], r[1]) : r);
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const AMBIENT = new Set(['idle', 'peck', 'walk']);
const ESCAPING = new Set(['panic', 'takeoff', 'flight']);
const FOLDED_AT = 0.36;       // seconds into the landing clip, as the wings close
const STANDING = new Set(['idle', 'peck', 'calm', 'alert']);

export class RoadsideHens {
  /**
   * @param {object} o
   * @param {THREE.Scene} o.scene
   * @param {{scene:THREE.Object3D, animations:THREE.AnimationClip[]}} o.model  a loaded GLTF fits
   * @param {(x:number,z:number)=>number}  [o.getGroundHeight]
   * @param {(x:number,z:number)=>boolean} [o.isSafe]   false on road, water, rocks...
   * @param {(type:string, position:THREE.Vector3)=>void} [o.onSound]  'cluck' | 'startled' | 'flap'
   * @param {(position:THREE.Vector3, size:number, puffs:number)=>void} [o.onDust]  kicked up at take-off, landing and in panic
   * @param {object} [o.config]  overrides for HEN_DEFAULTS; can be changed live on .config
   */
  constructor({ scene, model, getGroundHeight = () => 0, isSafe = () => true, onSound = () => {}, onDust = () => {}, config = {} }) {
    this.scene = scene;
    this.model = model;
    this.ground = getGroundHeight;
    this.isSafe = isSafe;
    this.onSound = onSound;
    this.onDust = onDust;
    this.config = { ...HEN_DEFAULTS, ...config };
    this.hens = [];
    this.clips = {};
    for (const c of model.animations) this.clips[c.name.toLowerCase()] = c;
    for (const n of ['idle', 'peck', 'walk', 'alert', 'panic', 'takeoff', 'flight', 'landing'])
      if (!this.clips[n]) console.warn(`RoadsideHens: model has no "${n}" clip`);
    this.fx = new HenFeathers(scene, this.config.maxFeathers);
  }

  /**
   * Spawn one flock around a point. Set .road first: points along its middle, [{ x, z }]. With sx, sz and edge too,
   * hens may go that many metres out on the side sx, sz points to, instead of maxRoadDistance.
   */
  addFlock(x, z, radius = this.config.flockRadius, count = Math.round(pick(this.config.flockSize))) {
    for (let i = 0; i < count; i++) {
      const p = this._spot(x, z, radius);
      this.hens.push(this._makeHen(x, z, p.x, p.z, radius));
    }
  }

  // Nearest road point, or null when no road was given.
  _nearestRoad(x, z) {
    let best = null, bd = Infinity;
    for (const p of this.road || []) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = p; } }
    return best;
  }

  _edge(rp, ox, oz) { return rp.edge && ox * rp.sx + oz * rp.sz > 0 ? rp.edge : this.config.maxRoadDistance; }

  _inside(x, z) {
    const rp = this._nearestRoad(x, z);
    return !rp || Math.hypot(x - rp.x, z - rp.z) < this._edge(rp, x - rp.x, z - rp.z);
  }

  // A random spot in the flock's area with no other hen on it or on its way there. If it is crowded, look a little
  // wider, and at worst take the freest spot found.
  _spot(cx, cz, radius, self = null) {
    let best = null, most = -1;
    for (let i = 0; i < 70 && most < this.config.spacing; i++) {
      const a = rand(0, Math.PI * 2), r = Math.sqrt(Math.random()) * radius * (1 + Math.max(0, i - 25) * 0.02);
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (!this._inside(x, z) || !(this.config.onRoad || this.isSafe(x, z))) continue;
      let room = Infinity;
      for (const o of this.hens) if (o !== self) {
        room = Math.min(room, Math.hypot(o.pos.x - x, o.pos.z - z));
        if (o.state === 'walk') room = Math.min(room, Math.hypot(o.target.x - x, o.target.z - z));
      }
      if (room > most) { most = room; best = { x, z }; }
    }
    return best || { x: cx, z: cz };
  }

  _makeHen(homeX, homeZ, x, z, radius) {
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
      home: { x: homeX, z: homeZ, radius }, pos: new THREE.Vector3(x, this.ground(x, z), z), lift: 0,
      yaw: rand(-Math.PI, Math.PI), spin: 0, roll: 0, vel: new THREE.Vector2(), dir: new THREE.Vector2(0, 1),
      target: { x, z }, pace: rand(0.85, 1.2), nerve: Math.random(), scaredBy: [], phase: rand(0, 10),
      flown: 0, range: 0, height: 1, away: false, threat: null, animDebt: Math.random() * 0.08, puff: 0,
      comb: bone('Comb'), wattles: bone('Wattles'), head: bone('Head'), wob: 0, wobV: 0, lastHead: 0, blocked: 0,
      nextCluck: rand(1, 9),
      stand: bone('HenStand'), fly: bone('HenFly'),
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
    h.scaredBy.length = 0;
    const r = Math.random();
    if (h.away || r < 0.3) {
      this._stroll(h);
    } else if (r < 0.75) {
      this._set(h, 'peck', rand(1.5, 4.5));
      this._play(h, 'peck', { fade: 0.25 });
    } else {
      this._set(h, 'idle', rand(1, 3.5));
      this._play(h, 'idle', { fade: 0.25 });
    }
  }

  _stroll(h) {
    h.target = this._spot(h.home.x, h.home.z, h.home.radius, h);
    this._set(h, 'walk', 40);
    this._play(h, 'walk', { speed: h.away ? 2.2 : 1 });
  }

  // Most urgent vehicle for this hen, as seen in the vehicle's own frame.
  // h.next: the most urgent one this hen has not fled from yet. h.over: one is about to pass close by or under it.
  _findThreat(h, vehicles) {
    const c = this.config;
    let best = null;
    h.next = null;
    h.over = false;
    for (const v of vehicles) {
      const speed = Math.hypot(v.velocity.x, v.velocity.z);
      if (speed < c.minVehicleSpeed) continue;
      const at = v.model.position, dx = h.pos.x - at.x, dz = h.pos.z - at.z;
      const reach = c.detectionRadius + speed * c.reactionTime;
      if (dx * dx + dz * dz > reach * reach) continue;
      const fx = v.velocity.x / speed, fz = v.velocity.z / speed;
      const along = dx * fx + dz * fz;             // > 0: hen is ahead
      const lat = dx * -fz + dz * fx;              // signed side offset
      if (along < -3 || Math.abs(lat) > c.laneWidth) continue;
      const eta = Math.max(0, along) / speed;
      const th = { v, fx, fz, along, lat, eta, speed };
      if (!best || eta < best.eta) best = th;
      if (along > -2.5 && eta < c.climbTime && Math.abs(lat) < c.climbWidth) h.over = true;
      if (along > 0 && !h.scaredBy.includes(v) && (!h.next || eta < h.next.eta)) h.next = th;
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
    const [a, b] = this.config.reactionDelay;
    const jumpy = h.away ? 0.35 : 1;      // just scared by another one: up again at once
    const delay = Math.min((a + (b - a) * h.nerve * rand(0.7, 1.3)) * jumpy, Math.max(0, th.eta - 0.45));
    h.away = true;
    h.scaredBy.push(th.v);
    this._set(h, 'alert', delay);
    this._play(h, 'alert', { fade: 0.05, once: true, speed: 1.3 });
    if (Math.random() < 0.7) this.onSound('startled', h.pos);
  }

  _takeoff(h) {
    this._set(h, 'takeoff', 0.28);
    this._play(h, 'takeoff', { fade: 0.05, once: true, speed: 1.4 });
    this.onDust(h.pos, h.size, 5);
    this.fx.burst(h.pos, h.size, Math.round(pick(this.config.featherBurst)), this.config.featherHeight);
    this.onSound('flap', h.pos);
  }

  // Still in the air from one vehicle when the next one comes: fly on, and climb until clear above it.
  _climb(h, th) {
    h.height = Math.max(h.height, pick(this.config.clearHeight));
    h.scaredBy.push(th.v);
    if (h.state === 'landing') { this._set(h, 'flight', 12); this._play(h, 'flight', { fade: 0.12 }); }
    this.fx.feathers(h.pos, h.size, 3, h.lift);
    this.onSound('startled', h.pos);
    this.onSound('flap', h.pos);
  }

  /**
   * Call once per frame.
   * @param {number} dt seconds
   * @param {THREE.Vector3} focus  camera position: distance LOD, and where the bold hens fly
   * @param {{model:THREE.Object3D, velocity:THREE.Vector3}[]} vehicles
   */
  update(dt, focus, vehicles) {
    dt = Math.min(dt, 0.05);
    this.camera = focus;
    const c = this.config;
    for (const h of this.hens) {
      const dist = Math.hypot(h.pos.x - focus.x, h.pos.z - focus.z);
      if (!dt) { h.root.visible = dist <= c.activeRadius; continue; }   // paused: only the camera moves
      if (dist > c.activeRadius) {
        if (h.root.visible) { h.root.visible = false; this._goHome(h); }
        continue;
      }
      h.root.visible = true;
      this._think(h, dt, vehicles);
      this._apply(h, dt);
      this._wings(h);
      h.animDebt += dt;
      if (dist < c.fullRateRadius || ESCAPING.has(h.state) || h.state === 'landing' || h.animDebt >= 1 / c.farAnimationFps) {
        h.mixer.update(h.animDebt);
        this._wobble(h, h.animDebt);
        h.animDebt = 0;
      }
    }
    if (dt) this.fx.update(dt);
  }

  _goHome(h) {
    const p = this._spot(h.home.x, h.home.z, h.home.radius, h);
    h.pos.set(p.x, this.ground(p.x, p.z), p.z);
    h.vel.set(0, 0); h.spin = 0; h.lift = 0; h.away = false;
    this._ambient(h);
  }

  _think(h, dt, vehicles) {
    const c = this.config;
    h.t += dt;
    const th = h.threat = this._findThreat(h, vehicles);
    const grounded = AMBIENT.has(h.state) || h.state === 'landing' || h.state === 'calm';
    const next = h.next;
    const airborne = h.state === 'flight' || h.state === 'takeoff' || (h.state === 'landing' && h.lift > 0.2);
    if (airborne) {
      if (next && next.eta < c.climbTime && Math.abs(next.lat) < c.climbWidth) this._climb(h, next);
    } else if (th && grounded && th.along > -1) this._startle(h, th);
    if (!airborne && h.state !== 'landing') h.lift = damp(h.lift, 0, 12, dt);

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
            this._play(h, 'panic', { fade: 0.06, speed: 1.8 });
            this.onDust(h.pos, h.size, 3);
          } else this._takeoff(h);
        }
        break;
      case 'panic':
        want = fly * 0.35;
        h.puff -= dt;
        if (h.puff < 0) { h.puff = 0.12; this.onDust(h.pos, h.size, 1); }
        if (h.t > h.dur || (th && th.eta < 0.35)) this._takeoff(h);
        break;
      case 'takeoff':
        want = fly * 0.8; accel = 12;
        h.lift = damp(h.lift, h.height * 0.6, 7, dt);
        if (h.t > h.dur) { this._set(h, 'flight', 12); this._play(h, 'flight', { fade: 0.08, speed: rand(1.35, 1.85) }); }
        break;
      case 'flight': {
        want = fly;
        h.flown += h.vel.length() * dt;
        if ((h.over || (th && th.along > 0)) && h.range - h.flown < 4) h.range += 4 * dt * h.pace + h.vel.length() * dt;
        const left = h.range - h.flown;
        const w = Math.sin(h.t * 5 + h.phase) * 0.35;       // drunken swerve
        dirX = h.dir.x * Math.cos(w) - h.dir.y * Math.sin(w);
        dirZ = h.dir.y * Math.cos(w) + h.dir.x * Math.sin(w);
        const ax = h.pos.x - this.camera.x, az = h.pos.z - this.camera.z, ad = Math.hypot(ax, az);
        if (ad < 2.2 && ad > 0.01) { dirX += ax / ad * (2.2 - ad) * 1.5; dirZ += az / ad * (2.2 - ad) * 1.5; }  // near miss, never through the lens
        const y = h.height * Math.min(1, Math.max(0, left) / 3.5) + Math.sin(h.t * 11 + h.phase) * 0.14;
        h.lift = Math.max(0, damp(h.lift, y, 6, dt));
        if (Math.random() < dt * 0.8) this.fx.feathers(h.pos, h.size, 1, h.lift);
        if (left <= 0 || h.t > h.dur) {
          this._set(h, 'landing', 0.7);
          this._play(h, 'landing', { fade: 0.08, once: true });
          h.fall = h.lift;
          this.onDust(h.pos, h.size, 3);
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
    // Not for one that will be above it by then: it flies on undisturbed.
    const above = th && h.state === 'flight' && h.height - (h.height - h.lift) * Math.exp(-6 * th.eta) > 2.2;
    if (th && th.along > -3 && !above) {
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
    const pushed = this._apart(h, dt);
    // Walking against another hen for this long: go somewhere else.
    h.blocked = pushed && h.state === 'walk' ? h.blocked + dt : 0;
    if (h.blocked > 0.8) { h.blocked = 0; h.target = this._spot(h.home.x, h.home.z, h.home.radius, h); }
    const rp = (h.away || pushed) && this._nearestRoad(h.pos.x, h.pos.z);
    if (rp) {                                   // slide along the verge instead of flying off behind things
      const ox = h.pos.x - rp.x, oz = h.pos.z - rp.z, od = Math.hypot(ox, oz), max = this._edge(rp, ox, oz);
      if (od > max - 1.2) {
        const nx = ox / od, nz = oz / od;
        const o = h.dir.x * nx + h.dir.y * nz;
        if (o > 0) { h.dir.x -= nx * o; h.dir.y -= nz * o; const l = h.dir.length(); if (l > 0.1) h.dir.divideScalar(l); else if (!h.over) h.range = Math.min(h.range, h.flown + 1); }
        const vo = h.vel.x * nx + h.vel.y * nz;
        if (vo > 0) { const k = Math.min(1, (od - max + 1.2) / 1.2); h.vel.x -= nx * vo * k; h.vel.y -= nz * vo * k; }
        if (od > max) { h.pos.x = rp.x + nx * max; h.pos.z = rp.z + nz * max; }
      }
    }
    this._keepOut(h, vehicles);
    h.pos.y = this.ground(h.pos.x, h.pos.z);
    // On the alert she already turns to where she will flee.
    if (h.state === 'alert') this._turn(h, Math.atan2(h.dir.x, h.dir.y), dt);
    else this._turn(h, h.vel.lengthSq() > 0.02 ? Math.atan2(h.vel.x, h.vel.y) : null, dt);
  }

  // Turn toward a heading like something with weight: gather speed, swing round, slow down into it. null: come to rest.
  _turn(h, heading, dt) {
    const c = this.config, scared = h.away || h.lift > 0.1, max = c.turnSpeed[scared ? 1 : 0], k = scared ? 12 : 8;
    let d = 0;
    if (heading !== null) {
      d = Math.atan2(Math.sin(heading - h.yaw), Math.cos(heading - h.yaw));
      // Nearly straight behind her either way round is as short: keep to the one she has begun.
      if (Math.abs(d) > 2.4 && d * h.spin < 0) d += Math.sign(h.spin) * Math.PI * 2;
    }
    // Steps of at most 1/120 s, or a slow frame overshoots.
    for (let left = dt; left > 1e-6; left -= 1 / 120) {
      const s = Math.min(left, 1 / 120);
      let push = k * k * d - 2 * k * h.spin;
      if (push * h.spin >= 0) push = THREE.MathUtils.clamp(push, -c.turnEase, c.turnEase);   // braking is not held back
      const spin = h.spin + push * s;
      h.spin = spin * h.spin < 0 ? 0 : THREE.MathUtils.clamp(spin, -max, max);   // stop before turning the other way
      h.yaw += h.spin * s;
      d -= h.spin * s;
    }
  }

  // Two hens never share a spot: the one that moves goes round the one that stands, and flying ones spread out.
  // True if it moved the hen.
  _apart(h, dt) {
    const c = this.config, stands = STANDING.has(h.state);
    let pushed = false;
    for (const o of this.hens) {
      if (o === h || !o.root.visible || Math.abs(o.lift - h.lift) > 1.2) continue;
      const gap = h.lift > 0.3 && o.lift > 0.3 ? c.wingSpacing : c.spacing;
      let nx = h.pos.x - o.pos.x, nz = h.pos.z - o.pos.z;
      const d = Math.hypot(nx, nz);
      if (d >= gap) continue;
      if (d > 0.01) { nx /= d; nz /= d; } else { nx = Math.sin(h.phase); nz = Math.cos(h.phase); }
      if (stands) {
        // Both stand too close: one walks off. A frightened one is about to run anyway.
        if (d < gap * 0.85 && h.state !== 'alert' && STANDING.has(o.state)) { this._stroll(h); return pushed; }
        continue;
      }
      const push = Math.min((gap - d) * (STANDING.has(o.state) ? 1 : 0.5), (h.state === 'walk' ? 1.4 : 6) * dt);
      // Heading straight at the other: also step aside, always to the same hand, so two that meet pass each other.
      const into = Math.min(0, h.vel.x * nx + h.vel.y * nz), side = into < 0 ? push * 0.8 : 0;
      // On foot, the closer it gets the less it can walk into the other.
      if (h.state === 'walk') { const k = into * Math.min(1, (gap - d) / (gap * 0.25)); h.vel.x -= nx * k; h.vel.y -= nz * k; }
      const px = nx * push - nz * side, pz = nz * push + nx * side, th = h.threat;
      // Never toward a truck that is coming.
      if (th && (px * -th.fz + pz * th.fx) * th.lat < 0) continue;
      h.pos.x += px; h.pos.z += pz;
      pushed = true;
    }
    return pushed;
  }

  // The last word: a hen inside a vehicle's outline, moving or parked, and not above it, is put beside it.
  _keepOut(h, vehicles) {
    if (h.lift > 2.1) return;
    for (const v of vehicles) {
      const at = v.model.position, dx = h.pos.x - at.x, dz = h.pos.z - at.z;
      if (dx * dx + dz * dz > 10) continue;
      const f = _f.set(0, 0, 1).applyQuaternion(v.model.quaternion), l = Math.hypot(f.x, f.z) || 1, fx = f.x / l, fz = f.z / l;
      const along = dx * fx + dz * fz, lat = dx * -fz + dz * fx;
      if (Math.abs(along) > 2.75 || Math.abs(lat) > 1.6) continue;
      const push = (lat < 0 ? -1.6 : 1.6) - lat;
      h.pos.x += -fz * push; h.pos.z += fx * push;
    }
  }

  _apply(h, dt) {
    h.root.position.set(h.pos.x, h.pos.y + h.lift, h.pos.z);
    h.roll = damp(h.roll, h.state === 'flight' ? Math.sin(h.t * 8 + h.phase) * 0.22 : 0, 14, dt);
    h.root.rotation.set(0, h.yaw, h.roll);
  }

  // Folded wings on the ground, open ones from the first panic until she has landed.
  _wings(h) {
    if (!h.stand || !h.fly) return;
    h.fly.visible = ESCAPING.has(h.state) || (h.state === 'landing' && h.current.time < FOLDED_AT);
    h.stand.visible = !h.fly.visible;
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
const _f = new THREE.Vector3(), _q = new THREE.Quaternion(), _x = new THREE.Vector3(1, 0, 0);

// One pooled InstancedMesh: one draw call for every flock together. The dust is the trucks' own, from juice.js.
class HenFeathers {
  constructor(scene, max) {
    this.scene = scene;
    this.max = max;
    this.live = [];
    const shape = new THREE.CircleGeometry(1, 5); shape.scale(0.4, 1, 1);
    const color = 0xfffaf0;
    this.mesh = new THREE.InstancedMesh(shape, new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.35, side: THREE.DoubleSide }), max);
    this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.mesh);
  }
  _add(p) { if (this.live.length < this.max) this.live.push(p); }
  feathers(o, s, n, lift = 0.3) {
    for (let i = 0; i < n; i++) this._add({ x: o.x + rand(-.15, .15), y: o.y + lift + 0.2, z: o.z + rand(-.15, .15), floor: o.y,
      vx: rand(-1, 1), vy: rand(.6, 1.8), vz: rand(-1, 1), t: 0, life: rand(1.4, 2.8), size: rand(.05, .084) * s, r: rand(0, 6) });
  }
  // Near-vertical plume: fast up, then a slow drifting fall.
  burst(o, s, n, height, lift = 0) {
    for (let i = 0; i < n; i++) this._add({ x: o.x + rand(-.2, .2), y: o.y + lift + rand(.2, .5), z: o.z + rand(-.2, .2), floor: o.y,
      vx: rand(-.7, .7), vy: pick(height) * 2.9, vz: rand(-.7, .7), t: 0, life: rand(2.6, 4.2), size: rand(.064, .1125) * s, r: rand(0, 6) });
  }
  update(dt) {
    let n = 0;
    for (const p of this.live) {
      p.t += dt;
      if (p.t > p.life) continue;
      const drag = Math.exp(-2.2 * dt);
      p.vx *= drag; p.vz *= drag;
      p.vy = damp(p.vy, -0.45, 2.5, dt);
      p.x += (p.vx + Math.sin(p.t * 4 + p.r) * 0.35) * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.y = Math.max(p.y, p.floor + 0.02);
      const s = p.size * Math.min(1, (1 - p.t / p.life) * 4);
      _e.set(Math.sin(p.t * 3 + p.r) + 1.2, p.r + p.t, Math.cos(p.t * 2.3));
      _m.compose(_v.set(p.x, p.y, p.z), _q.setFromEuler(_e), _s.setScalar(s));
      this.mesh.setMatrixAt(n, _m);
      this.live[n++] = p;
    }
    this.live.length = n;
    if (!n && !this.mesh.count) return;
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.dispose(); }
}
const _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler();
