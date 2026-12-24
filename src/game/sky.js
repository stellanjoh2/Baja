// Sky, fog, sun and shadows, and applyLook, which puts the tuner's settings into all of them.
import * as THREE from 'three/webgpu'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import {
  equirectUV,
  float,
  fog,
  mix,
  positionWorldDirection,
  rangeFogFactor,
  renderGroup,
  smoothstep,
  texture,
  uniform,
  vec2,
} from 'three/tsl'
import { setAmbientDust } from '../ambientDust.js'
import { setCruiseShipBrightness } from '../cruiseShip.js'
import { setCliffRock } from '../track/cliffRock.js'
import { setExhaustLights } from '../exhaustLights.js'
import { setFoliageHue, setLeafFinish, setPalmBrightness, setWind } from '../flora.js'
import { setGrassLook } from '../grass.js'
import { LOOK } from '../look.js'
import { SeaHemisphereLight, setFresnel } from '../seaLight.js'
import { setAsphaltSun, terrainHeight } from '../track.js'
import { setTruckBrightness, SHADOW_LAYER } from '../truck.js'
import { createWater } from '../water.js'
import { setWoodLook } from '../wood.js'
import { playerLook } from './applySettings.js'
import { game } from './state.js'

// The gain and turn fit this file to the look settings, which were tuned on an earlier sky:
// the same light on the ground at the same Brightness, the sun in the same place at the same Rotation.
// Measure both again when the file changes, and flareSkyElevation and flareSkyAzimuth in the look.
const HDRI_URL = '/textures/hdri/kloppenheim_06_puresky_2k.hdr'
const SKY_GAIN = 0.18 * 0.21
const ENV_GAIN = 0.28 * 0.21
const HDRI_TURN = -39

// Cosine-weighted mean radiance of the upper hemisphere of an equirect HDRI.
// Times environmentIntensity, this is what an upward-facing Lambert surface gets per unit albedo.
// HDRLoader keeps row 0 at the zenith. EXRLoader keeps row 0 at the nadir (flipY off).
function upwardDiffuse(hdri, step = 4) {
  const { data, width, height } = hdri.image
  const read = data instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat : (v) => v
  const rowOf = hdri.flipY === false ? (y) => height - 1 - y : (y) => y
  const sum = [0, 0, 0]
  let weight = 0
  for (let y = 0; y < height / 2; y += step) {
    const elev = Math.PI / 2 - ((y + 0.5) / height) * Math.PI
    const w = Math.sin(elev) * Math.cos(elev)
    const row = rowOf(y)
    for (let x = 0; x < width; x += step) {
      const i = (row * width + x) * 4
      for (let c = 0; c < 3; c++) sum[c] += read(data[i + c]) * w
      weight += w
    }
  }
  return sum.map((v) => v / weight)
}

export async function createSky({ renderer, scene, debug }) {
  const hdri = await new HDRLoader().loadAsync(HDRI_URL)
  hdri.mapping = THREE.EquirectangularReflectionMapping
  // scene.background skips fog — blend the HDRI into fog color toward the horizon.
  // Opacity scales that blend and the mesh fog, so 0 is clear and 1 is the full haze.
  // In the shared group: a plain material on something that stands still never hears of a change otherwise,
  // so far rocks and boats kept the dry air's fog under water.
  const fogSky = uniform(new THREE.Color(LOOK.fogColor)).setGroup(renderGroup)
  const fogNear = uniform(LOOK.fogNear).setGroup(renderGroup)
  const fogFar = uniform(LOOK.fogFar).setGroup(renderGroup)
  const fogOpacity = uniform(LOOK.fogOpacity).setGroup(renderGroup)
  scene.fogNode = fog(fogSky, rangeFogFactor(fogNear, fogFar).mul(fogOpacity))
  // Brightness multiplies the sky and lighting gains together.
  const skyIntensity = uniform(LOOK.hdriBrightness * SKY_GAIN)
  const hdriTurn = uniform(0)
  const skyUV = equirectUV()
  const skySample = texture(hdri, vec2(skyUV.x.sub(hdriTurn).fract(), skyUV.y)).rgb.mul(skyIntensity)
  const skyClear = smoothstep(float(-0.02), float(0.42), positionWorldDirection.y)
  const rawMix = uniform(0)
  const rawBg = uniform(new THREE.Color(0x2a2a2a))
  // The sky as the background draws it, looked up along any direction (the water's mirror).
  const skyAt = (dir) => {
    const uv = equirectUV(dir)
    const sky = texture(hdri, vec2(uv.x.sub(hdriTurn).fract(), uv.y)).rgb.mul(skyIntensity)
    return mix(fogSky, sky, mix(float(1), smoothstep(float(-0.02), float(0.42), dir.y), fogOpacity))
  }
  scene.backgroundNode = mix(mix(fogSky, skySample, mix(float(1), skyClear, fogOpacity)), rawBg, rawMix)
  scene.backgroundIntensity = 1
  scene.environment = hdri
  scene.environmentIntensity = LOOK.hdriBrightness * ENV_GAIN
  const skyDiffuse = upwardDiffuse(hdri)

  // The ranges sit past the old clip, still short of where the fog hides them.
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 900)
  camera.position.set(0, 5, -12)
  // Camera children (the sun flare) only draw when the camera is in the scene.
  scene.add(camera)
  const hemi = new SeaHemisphereLight()
  scene.add(hemi)
  const sun = new THREE.DirectionalLight()
  sun.castShadow = true
  sun.shadow.mapSize.set(2560, 2560)
  sun.shadow.camera.near = 0.5
  sun.shadow.camera.far = 142
  sun.shadow.camera.left = -65
  sun.shadow.camera.right = 65
  sun.shadow.camera.top = 65
  sun.shadow.camera.bottom = -65
  sun.shadow.bias = -0.0004
  // The trucks cast through merged meshes that no other camera draws (truck.js).
  sun.shadow.camera.layers.enable(SHADOW_LAYER)
  scene.add(sun, sun.target)
  const water = createWater(scene, sun, skyAt)
  const SUN_DISTANCE = 65
  const SUN_OFFSET = new THREE.Vector3()
  // Toward the sun in the sky picture, for the lens effects. The sunlight comes from SUN_OFFSET.
  const flareDir = new THREE.Vector3()
  const sunViewInverse = new THREE.Matrix4()
  const sunView = new THREE.Matrix4()

  let underwater = false
  // The fog and the sky while the lens is under water (cameras/sink.js); applyLook keeps the ones for above.
  const dryFog = { color: new THREE.Color(), near: 0, far: 1, opacity: 0, raw: 0 }
  const seaFog = { color: new THREE.Color(0.012, 0.216, 0.25), near: 3, far: 34, opacity: 1, raw: 1 }
  function useFog() {
    const f = underwater ? seaFog : dryFog
    fogSky.value.copy(f.color)
    fogNear.value = f.near
    fogFar.value = f.far
    fogOpacity.value = f.opacity
    rawMix.value = f.raw
    rawBg.value.set(0x2a2a2a)
    if (underwater) rawBg.value.copy(f.color)
    // The backdrop has a haze of its own, which would show through.
    if (made.vistas) made.vistas.visible = !underwater
  }
  function setUnderwater(on) {
    if (on === underwater) return
    underwater = on
    useFog()
  }

  // Filled in by whoever makes them. applyLook skips what isn't there yet.
  const made = { juice: null, grade: null, lensFlare: null, lampFlares: null, truckModel: null, vistas: null }
  // s: the tuner's look. The player's settings (brightness, effects switched off) go on top of it.
  function applyLook(tunerLook) {
    const s = playerLook(tunerLook)
    if (made.truckModel) setTruckBrightness(made.truckModel, s.carBrightness)
    setPalmBrightness(s.palmBrightness)
    setFoliageHue(s.foliageHue)
    setGrassLook(s.grassBrightness, s.grassHue)
    setLeafFinish(s.foliageGloss, s.foliageMetallic)
    setWind(s.wind)
    setAmbientDust(s.dustMotes, s.dustClouds)
    setCruiseShipBrightness(s.cruiseShipBrightness)
    setWoodLook(s.woodBrightness, s.woodSaturation)
    setCliffRock(s.cliffRock)
    setExhaustLights(s.nitroLight, s.popLight)
    renderer.toneMappingExposure = s.exposure
    sun.color.set(s.sunColor)
    sun.intensity = s.sunIntensity
    sun.shadow.intensity = s.sunShadowOpacity
    if (made.lensFlare) {
      made.lensFlare.intensity = s.flareIntensity
      made.lensFlare.ghostIntensity = s.flareGhostIntensity
      made.lensFlare.scale = s.flareScale
      made.lensFlare.enabled = !debug.raw
    }
    made.lampFlares?.apply(s, !debug.raw)
    SUN_OFFSET.setFromSphericalCoords(
      SUN_DISTANCE,
      THREE.MathUtils.degToRad(90 - s.sunElevation),
      THREE.MathUtils.degToRad(s.sunAzimuth),
    )
    flareDir.setFromSphericalCoords(
      1,
      THREE.MathUtils.degToRad(90 - s.flareSkyElevation),
      THREE.MathUtils.degToRad(s.flareSkyAzimuth - s.hdriRotation),
    )
    sunViewInverse.lookAt(SUN_OFFSET, new THREE.Vector3(), new THREE.Vector3(0, 1, 0))
    sunView.copy(sunViewInverse).invert()
    // The water adds its sunlight by hand, so a black sun is what turns it off.
    water.setSun(SUN_OFFSET, debug.raw ? 0x000000 : s.sunColor)
    water.setLook(s)
    setAsphaltSun(SUN_OFFSET)
    hemi.color.set(s.skyColor)
    hemi.groundColor.set(s.groundColor)
    hemi.seaColor.set(s.seaGroundColor)
    hemi.intensity = s.hemiIntensity
    setFresnel({
      strength: debug.raw ? 0 : s.fresnelStrength,
      radius: s.fresnelRadius,
      color: s.fresnelColor,
      ground: s.fresnelGround,
      leaves: s.fresnelLeaves,
    })
    scene.fog.color.set(s.fogColor)
    dryFog.color.set(s.fogColor)
    scene.fog.near = s.fogNear
    scene.fog.far = Math.max(s.fogFar, s.fogNear + 1)
    dryFog.near = scene.fog.near
    dryFog.far = scene.fog.far
    dryFog.opacity = debug.raw ? 0 : s.fogOpacity
    dryFog.raw = debug.raw ? 1 : 0
    useFog()
    skyIntensity.value = s.hdriBrightness * SKY_GAIN
    hdriTurn.value = THREE.MathUtils.degToRad(s.hdriRotation + HDRI_TURN) / (Math.PI * 2)
    scene.environmentRotation.y = THREE.MathUtils.degToRad(s.hdriRotation + HDRI_TURN)
    scene.environmentIntensity = s.hdriBrightness * ENV_GAIN
    if (made.vistas) made.vistas.rotation.y = THREE.MathUtils.degToRad(s.vistaRotation)
    water.turnFarShores(THREE.MathUtils.degToRad(s.vistaRotation))
    made.grade?.apply(debug.raw ? { ...s, bloomStrength: 0, aoStrength: 0 } : s)
    // Diffuse light on flat sunlit ground, matching three's Lambert (albedo / π per light).
    const up = Math.max(Math.sin(THREE.MathUtils.degToRad(s.sunElevation)), 0)
    const sunC = new THREE.Color(s.sunColor)
    const skyC = new THREE.Color(s.skyColor)
    const sunK = (s.sunIntensity * up) / Math.PI
    const hemiK = s.hemiIntensity / Math.PI
    made.juice.setLight(['r', 'g', 'b'].map((c, i) => sunC[c] * sunK + skyC[c] * hemiK + skyDiffuse[i] * scene.environmentIntensity))
  }

  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()
    // Moving the shadow camera by less than a texel makes every shadow edge crawl.
  function followShadows(subject) {
    tmpA.copy(subject)
    // The shadow map covers about 65 m around its center. Photos taken away from the truck bring it along.
    if (game.photo.on && Math.hypot(camera.position.x - tmpA.x, camera.position.z - tmpA.z) > 45) {
      camera.getWorldDirection(tmpB).setY(0).normalize()
      tmpA.copy(camera.position).addScaledVector(tmpB, 35)
      tmpA.y = terrainHeight(tmpA.x, tmpA.z)
    }
    tmpA.applyMatrix4(sunView)
    // Shadow detail in the settings changes the map size, so the texel is worked out each time.
    const SHADOW_TEXEL = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x
    tmpA.x = Math.round(tmpA.x / SHADOW_TEXEL) * SHADOW_TEXEL
    tmpA.y = Math.round(tmpA.y / SHADOW_TEXEL) * SHADOW_TEXEL
    tmpA.applyMatrix4(sunViewInverse)
    sun.target.position.copy(tmpA)
    sun.position.copy(tmpA).add(SUN_OFFSET)
  }

  return { camera, sun, flareDir, water, skyAt, made, applyLook, followShadows, setUnderwater }
}
