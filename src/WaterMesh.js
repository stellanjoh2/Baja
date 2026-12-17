// Local WaterMesh forked from three/addons — r187 builds the reflector inside
// Fn(), so the mirror plane can stick with a bad first-frame matrixWorld and
// wave normals get uniformly scaled (then cancelled by normalize). Upstream
// fixed this after r187; keep the patch here until three is bumped.
import {
  Color,
  FrontSide,
  Mesh,
  NodeMaterial,
  NodeUpdateType,
  Vector2,
  Vector3,
} from 'three/webgpu'
import {
  Fn,
  add,
  cameraFar,
  cameraNear,
  cameraPosition,
  cameraViewMatrix,
  float,
  inverseSqrt,
  normalize,
  perspectiveDepthToViewZ,
  positionView,
  positionWorld,
  sub,
  time,
  texture,
  vec2,
  vec3,
  max,
  dot,
  reflect,
  pow,
  smoothstep,
  uniform,
  reflector,
  shadow,
  mul,
  mix,
  viewportDepthTexture,
} from 'three/tsl'

export class WaterMesh extends Mesh {
  constructor(geometry, options = {}) {
    const material = new NodeMaterial()
    super(geometry, material)

    this.isWaterMesh = true
    this.waterNormals = texture(options.waterNormals)
    this.alpha = uniform(options.alpha !== undefined ? options.alpha : 1.0)
    this.size = uniform(options.size !== undefined ? options.size : 1.0)
    this.sunColor = uniform(new Color(options.sunColor !== undefined ? options.sunColor : 0xffffff))
    this.sunDirection = uniform(
      options.sunDirection !== undefined ? options.sunDirection : new Vector3(0.70707, 0.70707, 0.0),
    )
    this.waterColor = uniform(new Color(options.waterColor !== undefined ? options.waterColor : 0x7f7f7f))
    this.distortionScale = uniform(
      options.distortionScale !== undefined ? options.distortionScale : 20.0,
    )
    this.waveSpeed = uniform(options.waveSpeed !== undefined ? options.waveSpeed : 0.5)

    const getNoise = Fn(([uv]) => {
      const offset = time.mul(this.waveSpeed)
      const uv0 = uv.mul(1 / 103).add(offset.mul(vec2(1 / 17, 1 / 29))).toVar()
      const uv1 = uv.mul(1 / 107).sub(offset.mul(vec2(-1 / 19, 1 / 31))).toVar()
      const uv2 = uv.mul(vec2(1 / 8907.0, 1 / 9803.0)).add(offset.mul(vec2(1 / 101, 1 / 97))).toVar()
      const uv3 = uv.mul(vec2(1 / 1091.0, 1 / 1027.0)).sub(offset.mul(vec2(1 / 109, -1 / 113))).toVar()
      const noise = this.waterNormals
        .sample(uv0)
        .add(this.waterNormals.sample(uv1))
        .add(this.waterNormals.sample(uv2))
        .add(this.waterNormals.sample(uv3))
      return noise.mul(0.5).sub(1)
    })

    const noise = getNoise(positionWorld.xz.mul(this.size))
    const surfaceNormal = normalize(noise.xzy.mul(vec3(1.5, 1.0, 1.5)))

    const worldToEye = cameraPosition.sub(positionWorld)
    const invDistance = inverseSqrt(dot(worldToEye, worldToEye))
    const eyeDirection = worldToEye.mul(invDistance)

    // Unlit material, so the sun's shadow map is sampled by hand. Registered as the light's own
    // shadow node so the lit scene and the water share one shadow render.
    let sunLit = float(1)
    if (options.shadowLight) {
      const light = options.shadowLight
      light.shadow.shadowNode ??= shadow(light)
      sunLit = light.shadow.shadowNode
    }

    const reflection = reflect(this.sunDirection.negate(), surfaceNormal)
    const direction = max(0.0, dot(eyeDirection, reflection))
    const specularLight = pow(direction, 100).mul(this.sunColor).mul(2.0).mul(sunLit)
    const diffuseLight = max(dot(this.sunDirection, surfaceNormal), 0.0).mul(this.sunColor).mul(0.5).mul(sunLit)

    // Screen-aligned tilt so ripples warp the mirror instead of sliding with world XZ.
    const viewRight = vec2(cameraViewMatrix[0].x, cameraViewMatrix[2].x)
    const normalTilt = vec2(
      surfaceNormal.x.mul(viewRight.x).add(surfaceNormal.z.mul(viewRight.y)),
      surfaceNormal.z.mul(viewRight.x).sub(surfaceNormal.x.mul(viewRight.y)),
    )
    const distortion = vec2(normalTilt.x.negate(), normalTilt.y)
      .mul(add(0.001, invDistance))
      .mul(this.distortionScale)

    // Without real-time reflections the surface mirrors a flat sky color and skips the extra scene render.
    let mirror = uniform(new Color(options.skyColor !== undefined ? options.skyColor : 0xa9b8c0))
    this._reflector = null
    if (options.reflections !== false) {
      const mirrorSampler = reflector({
        resolutionScale: options.resolutionScale !== undefined ? options.resolutionScale : 0.5,
        bounces: false,
      })
      mirrorSampler.uvNode = mirrorSampler.uvNode.add(distortion)
      // RenderPipeline can draw the scene more than once per frame; refresh per render
      // so the mirror never keeps a stale pass texture.
      mirrorSampler.reflector.updateBeforeType = NodeUpdateType.RENDER
      this.add(mirrorSampler.target)
      this._reflector = mirrorSampler.reflector
      mirror = mirrorSampler.rgb
    }

    material.side = options.side !== undefined ? options.side : FrontSide
    material.fog = options.fog === true
    // After the opaque land, before sprites. Depth writes stay off so the bank shows through.
    material.transparent = true
    material.depthWrite = false
    this.renderOrder = -1

    // Depth of the surface behind this fragment, in meters. Foam only where that
    // bottom meets the plane. Objects in front (trees, people) never reach this test.
    const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(), cameraNear, cameraFar)
    const gap = max(sub(positionView.z, sceneZ), 0)
    const foamEdge = add(0.85, noise.x.mul(0.4))
    const patch = smoothstep(float(-0.15), float(0.5), noise.y)
    const foam = smoothstep(foamEdge.mul(0.15), foamEdge, gap).oneMinus().mul(mix(float(0.35), float(1), patch))
    // Shore mask from a baked field (1 in the shallows, 0 offshore), so the beach
    // stays lighter even when the view-space gap reads as deep water.
    const shoreOrigin = uniform(new Vector2(options.shoreOrigin.x, options.shoreOrigin.y))
    const shoreSize = uniform(new Vector2(options.shoreSize.x, options.shoreSize.y))
    const shoreUv = positionWorld.xz.sub(shoreOrigin).div(shoreSize)
    const shoreMask = smoothstep(float(-0.001), float(0), shoreUv.x)
      .mul(smoothstep(float(-0.001), float(0), shoreUv.y))
      .mul(smoothstep(float(-0.001), float(0), float(1).sub(shoreUv.x)))
      .mul(smoothstep(float(-0.001), float(0), float(1).sub(shoreUv.y)))
    const shoreColor = texture(options.shoreMap, shoreUv).mul(shoreMask)
    const shore = shoreColor.x
    const clear = shoreColor.y
    const shallowCyan = vec3(0.1, 0.58, 0.6)
    const waterTint = mix(this.waterColor, shallowCyan, shore.mul(0.5))
    const alpha = mix(float(0.22), float(0.9), smoothstep(float(0.15), float(3.2), gap))
      .mul(mix(float(0.34), float(1), clear.oneMinus()))
      .mul(this.alpha)
    material.opacityNode = mix(alpha, float(1), foam)

    material.colorNode = Fn(() => {
      const theta = max(dot(eyeDirection, surfaceNormal), 0.0)
      const oneMinusTheta = sub(1.0, theta)
      const oneMinusTheta2 = oneMinusTheta.mul(oneMinusTheta)
      const reflectance = add(0.02, mul(0.98, oneMinusTheta2.mul(oneMinusTheta2).mul(oneMinusTheta)))
      const scatter = waterTint.mul(theta)
      // Sun is warm sand; light the ripples in the water color so the surface stays cyan.
      const sunOnWater = diffuseLight.mul(waterTint).mul(2.2)
      const reflected = mix(mirror, shallowCyan, shore.mul(0.3))
      const body = mix(sunOnWater.add(scatter), reflected.add(specularLight), reflectance)
      return mix(body, vec3(1), foam)
    })()
  }

  get resolutionScale() {
    return this._reflector?.resolutionScale
  }

  set resolutionScale(value) {
    if (this._reflector) this._reflector.resolutionScale = value
  }
}
