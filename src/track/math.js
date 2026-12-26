// Small math helpers shared by the track files.

export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

export function smoothstep(t) {
  t = clamp(t, 0, 1)
  return t * t * (3 - 2 * t)
}

// Berm/wall ramps: pull 25% toward linear so the mid-slope is less cliff-like.
export function softBank(t) {
  t = clamp(t, 0, 1)
  const s = t * t * (3 - 2 * t)
  return 0.25 * t + 0.75 * s
}

export function lerp(a, b, t) {
  return a + (b - a) * t
}

export function lerpT(a, b, w) {
  let d = b - a
  if (d > 0.5) d -= 1
  if (d < -0.5) d += 1
  return a + d * w
}

export function unit2(x, z) {
  const len = Math.hypot(x, z) || 1
  return { x: x / len, z: z / len }
}

export function band(t, a, b, fade) {
  return smoothstep((t - a) / fade) * smoothstep((b - t) / fade)
}

export function hump(t, center, width) {
  let d = Math.abs(t - center)
  if (d > 0.5) d = 1 - d
  return 1 - smoothstep(d / width)
}

export function placeYaw(mesh, x, z, yaw, y, lateral) {
  const rx = Math.cos(yaw)
  const rz = -Math.sin(yaw)
  mesh.position.set(x + rx * lateral, y, z + rz * lateral)
  mesh.rotation.y = yaw
}

// Which side something is on, for a listener facing (fx, fz): 1 straight to the right, -1 to the left, as a stereo
// panner has it. dx, dz: from the listener to it. Facing +z, +x is on the LEFT.
export function toTheRight(dx, dz, fx, fz) {
  return (dz * fx - dx * fz) / (Math.hypot(dx, dz) * Math.hypot(fx, fz) || 1)
}
