// Public files live under Vite's base. GitHub Pages serves the build at /Baja/, not the site root.
import * as THREE from 'three/webgpu'

export function assetUrl(path) {
  if (typeof path !== 'string') return path
  const base = import.meta.env.BASE_URL
  if (base !== '/' && path.startsWith(base)) return path
  if (path.startsWith('/') && !path.startsWith('//')) return base + path.slice(1)
  return path
}

THREE.DefaultLoadingManager.setURLModifier(assetUrl)
