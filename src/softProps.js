// Colliders of things that don't ring when a truck rubs them, so the metal scrape stays silent.
// Soft plastic still sparks like everything else; wood gives dust and splinters instead
// (splinters.js). Anything not marked counts as hard.
const soft = new Set()
const wood = new Set()

export function markSoft(collider) {
  soft.add(collider.handle)
  return collider
}

export function markWood(collider) {
  wood.add(collider.handle)
  return markSoft(collider)
}

export const isSoft = (collider) => soft.has(collider.handle)
export const isWood = (collider) => wood.has(collider.handle)

// Walls a truck slides along by rule (barrierGlide.js), which also decides when one is hit hard enough
// to be thrown back off it.
const glide = new Set()

export function markGlide(collider) {
  glide.add(collider.handle)
  return collider
}

export const isGlide = (collider) => glide.has(collider.handle)
