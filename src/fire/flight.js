// Particles the graphics card flies by itself, as in sparks.js: the CPU writes each one once, with where and
// when it starts, and the vertex shader works out where it is now. With none in the air nothing is drawn.
import * as THREE from 'three/webgpu'
import { exp, instancedBufferAttribute, max, uniform, vec3 } from 'three/tsl'

// a: start (xyz) and when. b: speed (xyz) and life. c: size at the start and the end, a random number, and kind.
// d: drag, pull (m/s², up is positive), and two for the material to use.
// packed: a new one takes the lowest free place instead of the next one round, so only the first few places are in use
// and `used` says how many to draw. For heavy shapes that write depth; it mixes up the order see-through ones are drawn in.
export function createFlight(count, packed = false) {
  const make = () => new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  const attributes = [make(), make(), make(), make()]
  for (let i = 0; i < count; i++) {
    attributes[0].array[i * 4 + 3] = -999
    attributes[1].array[i * 4 + 3] = 1
  }
  const clock = uniform(0)
  const [a, b, c, d] = attributes.map((attribute) => instancedBufferAttribute(attribute))
  const time = clock.sub(a.w)
  const age = max(time, 0)
  const reach = exp(age.mul(d.x).negate()).oneMinus().div(d.x)
  const at = a.xyz.add(b.xyz.mul(reach)).add(vec3(0, age.mul(age).mul(d.y).mul(0.5), 0))
  const speed = b.xyz.mul(exp(age.mul(d.x).negate())).add(vec3(0, age.mul(d.y), 0))
  // 0 to 1 over its life. Not born yet, or over: alive is 0, and the material draws it at no size.
  const share = age.div(b.w)
  const alive = time.greaterThan(0).and(share.lessThan(1)).select(1, 0)

  let cursor = 0
  let fresh = 0
  let restAt = 0
  // Packed only: when each place is free again, and the places written since the last upload.
  const freeAt = new Float32Array(count).fill(-999)
  let first = count
  let last = -1
  let used = packed ? 0 : count

  function place() {
    if (!packed) return cursor
    let soonest = 0
    for (let i = 0; i < count; i++) {
      if (freeAt[i] <= clock.value) return i
      if (freeAt[i] < freeAt[soonest]) soonest = i
    }
    return soonest
  }

  return {
    clock, a, b, c, d, at, speed, age, share, alive,
    get used() { return used },
    // delay: seconds from now that it appears.
    add(x, y, z, vx, vy, vz, { life, size0, size1, kind = 0, drag = 1, pull = 0, delay = 0, u = 0, v = 0 }) {
      const slot = place()
      const p = slot * 4
      cursor = (slot + 1) % count
      first = Math.min(first, slot)
      last = Math.max(last, slot)
      freeAt[slot] = clock.value + delay + life
      fresh = Math.min(fresh + 1, count)
      attributes[0].array.set([x, y, z, clock.value + delay], p)
      attributes[1].array.set([vx, vy, vz, life], p)
      attributes[2].array.set([size0, size1, Math.random(), kind], p)
      attributes[3].array.set([Math.max(drag, 0.01), pull, u, v], p)
      restAt = Math.max(restAt, clock.value + delay + life)
    },
    // Whether there is anything to draw.
    update(dt) {
      if (fresh > 0) {
        const start = packed ? first : (cursor - fresh + count) % count
        const head = packed ? last - first + 1 : Math.min(fresh, count - start)
        for (const attribute of attributes) {
          attribute.clearUpdateRanges()
          attribute.addUpdateRange(start * 4, head * 4)
          if (!packed && fresh > head) attribute.addUpdateRange(0, (fresh - head) * 4)
          attribute.needsUpdate = true
        }
        fresh = 0
        first = count
        last = -1
      }
      clock.value += dt
      if (packed) for (used = count; used > 0 && freeAt[used - 1] <= clock.value;) used--
      return clock.value < restAt
    },
    clear() {
      for (let i = 0; i < count; i++) attributes[0].array[i * 4 + 3] = -999
      for (const attribute of attributes) attribute.clearUpdateRanges()
      attributes[0].needsUpdate = true
      restAt = 0
      fresh = 0
      freeAt.fill(-999)
      first = count
      last = -1
    },
  }
}
