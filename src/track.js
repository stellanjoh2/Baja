// The track and the ground it runs over. This file only passes on what the rest of the game uses;
// the code is in track/, where each file imports only from the ones listed above it.
export { CHICANE, inChicane, COAST, inCoast, BAY, inBay } from './track/detours.js'
export { pointAtS, pointAtT } from './track/centerline.js'
export { closest as nearestOnTrack } from './track/nearest.js'
export { CENTERLINE, GATES } from './track/profile.js'
export {
  onBay,
  bayStart as BAY_START,
  bayEnd as BAY_END,
  SCATTER_LENGTH,
  scatterS,
} from './track/seaRoads.js'
export { nearBridge, BRIDGE_END, WING_END } from './track/bridges.js'
export { nearPaddock, framePoint } from './track/paddockGround.js'
export { nearVillaLane } from './track/villaGround.js'
export {
  terrainHeight,
  plotHeight,
  onPavement,
  pavedShare,
  isOffLimits,
  pastReach,
  roadDistance,
  WATER_LEVEL,
  TRACK_LENGTH,
  TRACK_HALF,
  JUMP_S,
  BRIDGE_S,
  GORGE_S,
  START_POINTS,
  gridPose,
} from './track/terrain.js'
export { groundTint, beachWeight } from './track/surface.js'
export { groundGrid, groundFace, addGroundCollider } from './track/groundMesh.js'
export { setAsphaltSun } from './track/asphalt.js'
export {
  GROUND_LAYERS,
  GRAVEL,
  GRASS,
  GRASS_FADE,
  setForestPatches,
  grassCover,
  groundColorAt,
  grassCoverAt,
  grassGroundAt,
} from './track/groundCover.js'
export { loadGroundTexture, decodePackedNormal } from './track/groundTextures.js'
export { terrainMaterial } from './track/groundMaterial.js'
export { nearStartArch } from './track/startArch.js'
export { firstTurnRockSpots, addBridgeCollider, buildWorld } from './track/buildWorld.js'
