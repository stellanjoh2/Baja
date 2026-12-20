// Loads models and textures, including KTX2 ones, which stay compressed in graphics memory.
// scripts/compress_textures.py makes the KTX2 files.
import * as THREE from 'three/webgpu'
import { GLTFLoader as PlainGLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { assetUrl } from './assetUrl.js'

// One for the whole game: each brings its own workers and a copy of the transcoder.
let ktx2 = null
let ready = null
const started = new Promise((resolve) => { ready = resolve })

// What the graphics card can read decides what KTX2 is turned into, so this waits for the renderer.
export function startTextures(renderer) {
  // Copied from three/examples/jsm/libs/basis. Copy them again when three.js is updated.
  ktx2 = new KTX2Loader().setTranscoderPath(assetUrl('/basis/')).detectSupport(renderer)
  ready(ktx2)
}

// Use this instead of the one in three.js, which can't open models with KTX2 in them.
export class GLTFLoader extends PlainGLTFLoader {
  constructor(manager) {
    super(manager)
    if (ktx2) this.setKTX2Loader(ktx2)
  }
}

// A KTX2 texture to use right away; its picture follows, as with THREE.TextureLoader. It is stored
// upside down already, so the same UVs fit.
export function loadTexture(url) {
  const texture = new THREE.CompressedTexture([], 4, 4)
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  started
    .then((loader) => loader.loadAsync(url))
    .then((loaded) => {
      texture.image = loaded.image
      texture.mipmaps = loaded.mipmaps
      texture.format = loaded.format
      texture.type = loaded.type
      texture.needsUpdate = true
    })
    .catch((error) => console.error(`Could not load ${url}`, error))
  return texture
}
