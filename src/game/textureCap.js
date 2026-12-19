// Dev only: tries out smaller textures without touching any files. Open the game with ?tex=128
// and no image texture is larger than that on its longest side. It can't go above what ships
// (256 px, from scripts/shrink_textures.py, which can also make them larger).
//
// Each texture is uploaded as usual, then replaced on the graphics card by its own smaller mipmaps,
// so it looks as if the file had been made at that size. Left alone: the sky and its reflections,
// shadows, screen buffers, video, and textures that hold data instead of a picture (no mipmaps).
// It reaches into three.js internals (0.187), so check it again when three.js is updated.
export function capTextures(renderer, cap) {
  if (!renderer.backend.isWebGPUBackend) {
    console.warn('?tex= only works with WebGPU; textures are full size')
    return
  }
  const { backend, info } = renderer
  const { device } = backend
  const textures = renderer._textures
  const update = textures.updateTexture
  const seen = new WeakMap() // texture -> the version that was looked at
  const shrunk = new WeakSet()

  function shrink(texture) {
    const data = backend.get(texture)
    const full = data.texture
    if (!full || full.mipLevelCount < 2 || full.depthOrArrayLayers > 1 || full.format.includes('float')) return
    const block = texture.isCompressedTexture ? 4 : 1
    let { width, height } = full
    let drop = 0
    while (Math.max(width, height) > cap && drop < full.mipLevelCount - 1) {
      // A compressed texture has to be a whole number of 4 px blocks.
      if ((width >> 1) % block || (height >> 1) % block) break
      width = Math.max(1, width >> 1)
      height = Math.max(1, height >> 1)
      drop++
    }
    if (!drop) return

    const small = device.createTexture({
      label: full.label,
      size: [width, height],
      mipLevelCount: full.mipLevelCount - drop,
      format: full.format,
      usage: full.usage,
    })
    const encoder = device.createCommandEncoder()
    for (let level = 0; level < small.mipLevelCount; level++) {
      // Compressed copies cover whole blocks, also where the mipmap is smaller than one.
      const size = [width, height].map((side) => Math.ceil(Math.max(1, side >> level) / block) * block)
      encoder.copyTextureToTexture({ texture: full, mipLevel: level + drop }, { texture: small, mipLevel: level }, size)
    }
    device.queue.submit([encoder.finish()])
    data.texture = small
    full.destroy()
    shrunk.add(texture)

    // Updates the Inspector's (F5) memory numbers. three.js counts a compressed texture as 1 byte, so
    // they show only what the uncompressed ones save.
    const before = info.memoryMap.get(texture) ?? 0
    const saved = before - before / 4 ** drop
    info.memoryMap.set(texture, before - saved)
    info.memory.texturesSize -= saved
    info.memory.total -= saved
  }

  textures.updateTexture = function (texture, options) {
    const isTarget = texture.isRenderTargetTexture || texture.isDepthTexture || texture.isFramebufferTexture
    // A changed picture doesn't fit the small texture, so it starts over at full size.
    if (shrunk.has(texture) && seen.get(texture) !== texture.version) {
      shrunk.delete(texture)
      texture.dispose()
    }
    const result = update.call(this, texture, options)
    const ready = texture.version > 0 && this.get(texture).isDefaultTexture === false
    if (!isTarget && ready && seen.get(texture) !== texture.version) {
      seen.set(texture, texture.version)
      shrink(texture)
    }
    return result
  }
  console.info(`Texture test: nothing larger than ${cap} px`)
}
