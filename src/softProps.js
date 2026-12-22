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
