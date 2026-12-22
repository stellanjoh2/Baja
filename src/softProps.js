// Colliders of things that don't ring when a truck rubs them: wood and soft plastic. They spark like
// everything else, but the metal scrape stays silent. Anything not marked counts as hard.
const soft = new Set()

export function markSoft(collider) {
  soft.add(collider.handle)
  return collider
}

export const isSoft = (collider) => soft.has(collider.handle)
