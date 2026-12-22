// Distance haze, shared by the backdrop islands (vistas.js) and the open sea (WaterMesh.js), so both
// fade by the same amount at the same distance. The fog sliders are separate and go on top.
import { cameraPosition, exp, float, length, min, normalize, positionWorld, varying, vec3 } from 'three/tsl'

const HAZE_LENGTH = 1700
const HAZE_CEILING = 0.6
// [turned to the side, up]. Four looks to the sides blur the clouds out; a single one drew them as
// streaks down the hills.
const HAZE_LOOKS = [[-0.32, 0.12], [-0.11, 0.2], [0.11, 0.12], [0.32, 0.2]]

// The far sky along the view, so distant things fade into what is behind them. Looking into the
// sun the sky is many times brighter than any haze, hence the ceiling.
// Smooth enough to work out per vertex, which keeps the sky lookups off every pixel.
export function hazeColor(skyAt, looks = HAZE_LOOKS, ceiling = HAZE_CEILING) {
  const ray = positionWorld.sub(cameraPosition)
  const ahead = normalize(vec3(ray.x, 0, ray.z))
  return varying(looks.map(([turned, up]) => {
    const dir = normalize(vec3(ahead.x.sub(ahead.z.mul(turned)), up, ahead.z.add(ahead.x.mul(turned))))
    return min(skyAt(dir), vec3(ceiling))
  }).reduce((a, v) => a.add(v)).div(looks.length))
}

// 0 at the camera, about 0.25 at 500 m.
export const hazeAmount = () => float(1).sub(exp(length(positionWorld.sub(cameraPosition)).div(-HAZE_LENGTH)))
