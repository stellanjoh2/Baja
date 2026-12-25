"""Makes the helicopter's three-bladed rotor blur, public/textures/vfx/helicopter_rotor_disc.png.

    python3 scripts/rotor_disc_texture.py

The game's rotor blur ("Spinning Helicopter Rotor Disc.png", also on the drone and the plane) shows four blades.
The H120 has three, so this spreads three of its streaks over the circle and clears the middle, where the modeled
hub turns. The first blade points right, like the first arm of MainRotor in scripts/helicopter_blender.py.
"""
import os

import numpy as np
from PIL import Image

FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'textures', 'vfx')
# Measured in the source: its middle, its radius, and where its streaks are darkest (degrees, clockwise).
CENTER, RADIUS = (125.5, 126.0), 118.5
STREAKS = (64, 149, 241)
# Share of the radius that is clear in the middle, and where the blur is whole.
CLEAR, WHOLE = 0.13, 0.27
# Degrees either side of a seam over which one streak's picture fades into the next.
BLEND = 14

source = np.asarray(Image.open(os.path.join(FOLDER, 'Spinning Helicopter Rotor Disc.png')).convert('RGBA')).astype(float)
source[..., :3] *= source[..., 3:] / 255
size = source.shape[0]


def sample(x, y):
    x, y = np.clip(x, 0, size - 1.001), np.clip(y, 0, size - 1.001)
    i, j = x.astype(int), y.astype(int)
    fx, fy = (x - i)[..., None], (y - j)[..., None]
    return (source[j, i] * (1 - fx) + source[j, i + 1] * fx) * (1 - fy) + (source[j + 1, i] * (1 - fx) + source[j + 1, i + 1] * fx) * fy


# Drawn at double size and averaged down.
n = size * 2
y, x = (np.mgrid[0:n, 0:n] + 0.5) / 2 - size / 2
r, angle = np.hypot(x, y), np.degrees(np.arctan2(y, x))
total, weight = np.zeros((n, n, 4)), np.zeros((n, n, 1))
for k, streak in enumerate(STREAKS):
    off = (angle - 120 * k + 180) % 360 - 180
    share = np.clip((60 + BLEND - np.abs(off)) / (2 * BLEND), 0, 1)[..., None]
    old = np.radians(streak + off * 0.75)
    total += sample(CENTER[0] + r * np.cos(old), CENTER[1] + r * np.sin(old)) * share
    weight += share
out = total / weight
t = np.clip((r / RADIUS - CLEAR) / (WHOLE - CLEAR), 0, 1)
out *= (t * t * (3 - 2 * t))[..., None]
out[r > size / 2 - 1] = 0
out = out.reshape(size, 2, size, 2, 4).mean(axis=(1, 3))
alpha = out[..., 3:]
out[..., :3] = np.where(alpha > 0.5, out[..., :3] / np.maximum(alpha, 0.5) * 255, 60)
Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8)).save(os.path.join(FOLDER, 'helicopter_rotor_disc.png'), optimize=True)
