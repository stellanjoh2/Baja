// After every step Rapier's JavaScript side walks every body and collider in the world, looking for ones that
// tearing or cutting a soft body made or removed. The game has no soft bodies, and everything it creates or removes
// through the world is listed at that moment, so the walk never finds anything. It cost about a third of world.step().
export function skipSoftBodyUpkeep(world) {
  const { createSoftBody, mapNewSoftBodies } = world
  world.mapNewSoftBodies = () => {}
  // Back on by itself, should the game ever get one.
  world.createSoftBody = function (desc) {
    world.mapNewSoftBodies = mapNewSoftBodies
    return createSoftBody.call(world, desc)
  }
}
