"""Paints the start arch atlas: the arch front in arch-space meters on top, feather flags in a strip below.

Run with system python (needs Pillow): python3 scripts/start_arch_texture.py
The Blender build script (start_arch_blender.py) imports ARCH_* / FLAG_* to lay out UVs to match.
"""
import math
import os

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:  # Blender's Python only needs the layout constants.
    Image = ImageDraw = ImageFont = None

SIZE = (4096, 2048)
SS = 2  # supersample, then downscale for anti-aliased polygons

# Arch silhouette in meters (x lateral, z up). Outer runs foot to foot over the top, inner runs back.
ARCH_OUTER = [(-10.2, 0.0), (-9.2, 6.8), (-7.3, 9.1), (7.3, 9.1), (9.2, 6.8), (10.2, 0.0)]
ARCH_INNER = [(8.2, 0.0), (7.6, 5.8), (6.6, 7.0), (-6.6, 7.0), (-7.6, 5.8), (-8.2, 0.0)]
ARCH_X0, ARCH_X1, ARCH_TOP = -10.4, 10.4, 9.3
ARCH_PPM = SIZE[0] / (ARCH_X1 - ARCH_X0)
ARCH_ROWS = math.ceil(ARCH_TOP * ARCH_PPM)

FLAG_LEN, FLAG_WIDE = 3.6, 0.85
FLAG_PPM = (SIZE[1] - ARCH_ROWS - 8) / FLAG_WIDE
FLAG_ROW0 = SIZE[1] - round(FLAG_WIDE * FLAG_PPM)
FLAG_STEP = 1320  # px between flag designs along u

YELLOW = (242, 186, 22)
MAGENTA = (226, 22, 120)
BLACK = (22, 22, 24)
RIM = (14, 14, 15)
WHITE = (240, 238, 232)

FONTS = '/System/Library/Fonts/Supplemental/'
HEAVY = FONTS + 'Arial Black.ttf'
CONDENSED = FONTS + 'DIN Condensed Bold.ttf'
# Away from a Mac: Inter Black stands in for Arial Black. There is no stand-in for DIN Condensed.
if not os.path.exists(HEAVY):
    HEAVY = '/usr/share/fonts/opentype/inter/Inter-Black.otf'

# The game's name, in two words: the first in the main colour, the second in the second colour.
NAME = ('BOUNCE', 'CLUB')


def px(x, z):
    return ((x - ARCH_X0) * ARCH_PPM * SS, (ARCH_TOP - z) * ARCH_PPM * SS)


def offset_line(pts, d):
    """Offsets an open polyline by d to its left (miter joins)."""
    out = []
    for i, p in enumerate(pts):
        ns = []
        for a, b in ((pts[i - 1], p) if i > 0 else (None, None), (p, pts[i + 1]) if i < len(pts) - 1 else (None, None)):
            if a is None:
                continue
            dx, dz = b[0] - a[0], b[1] - a[1]
            l = math.hypot(dx, dz)
            ns.append((-dz / l, dx / l))
        nx = sum(n[0] for n in ns)
        nz = sum(n[1] for n in ns)
        l = math.hypot(nx, nz)
        nx, nz = nx / l, nz / l
        scale = d / max(0.3, nx * ns[0][0] + nz * ns[0][1])
        out.append((p[0] + nx * scale, p[1] + nz * scale))
    return out


def cut_line(pts, length):
    out = [pts[0]]
    left = length
    for a, b in zip(pts, pts[1:]):
        seg = math.hypot(b[0] - a[0], b[1] - a[1])
        if seg >= left:
            t = left / seg
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
            return out
        out.append(b)
        left -= seg
    return out


def stripe(draw, path, d0, d1, length, color, taper=1.6):
    """Band between offsets d0..d1 inward of path, running `length` m and tapering to a point."""
    a = cut_line(offset_line(path, d0), length)
    b = cut_line(offset_line(path, d1), length - taper)
    draw.polygon([px(*p) for p in a + b[::-1]], fill=color)


def text_layer(text, font_path, height_px, color, italic=0.0, tracking=0):
    font = ImageFont.truetype(font_path, height_px)
    widths = [font.getlength(ch) for ch in text]
    w = int(sum(widths) + tracking * (len(text) - 1) + height_px * (abs(italic) + 0.2))
    asc, desc = font.getmetrics()
    layer = Image.new('RGBA', (w, asc + desc), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x = 0
    for ch, cw in zip(text, widths):
        d.text((x, 0), ch, font=font, fill=color)
        x += cw + tracking
    bbox = layer.getbbox()
    layer = layer.crop(bbox)
    if italic:
        h = layer.height
        extra = int(h * italic)
        layer = layer.transform((layer.width + extra, h), Image.AFFINE, (1, italic, -extra, 0, 1, 0), Image.BICUBIC)
    return layer


def paste_center(img, layer, cx, cy, angle=0):
    if angle:
        layer = layer.rotate(angle, expand=True, resample=Image.BICUBIC)
    img.alpha_composite(layer, (int(cx - layer.width / 2), int(cy - layer.height / 2)))


def logo(height_px, mad=YELLOW, cup=WHITE, slashes=MAGENTA, width_px=None):
    """BOUNCE CLUB /// lockup, heavy italic like the truck livery. Shrinks to fit width_px."""
    if width_px:
        wide = logo(height_px, mad, cup, slashes)
        if wide.width > width_px:
            height_px = int(height_px * width_px / wide.width)
    parts = [text_layer(NAME[0], HEAVY, height_px, mad, italic=0.22), text_layer(NAME[1], HEAVY, height_px, cup, italic=0.22)]
    gap = int(height_px * 0.28)
    slash_w = int(height_px * 0.85)
    cap = parts[0].height
    w = parts[0].width + gap + parts[1].width + gap + slash_w
    layer = Image.new('RGBA', (w, cap), (0, 0, 0, 0))
    layer.alpha_composite(parts[0], (0, 0))
    layer.alpha_composite(parts[1], (parts[0].width + gap, cap - parts[1].height))
    d = ImageDraw.Draw(layer)
    x0 = parts[0].width + gap + parts[1].width + gap
    lean = cap * 0.42
    for i in range(3):
        sx = x0 + i * slash_w * 0.34
        d.polygon([(sx, cap), (sx + slash_w * 0.17, cap), (sx + slash_w * 0.17 + lean, 0), (sx + lean, 0)], fill=slashes)
    return layer


def checker(draw, x0, x1, z_top, rows, size, colors=(WHITE, BLACK)):
    cols = int(round((x1 - x0) / size))
    size = (x1 - x0) / cols
    for r in range(rows):
        for c in range(cols):
            x = x0 + c * size
            z = z_top - r * size
            draw.rectangle([px(x, z), px(x + size, z - size)], fill=colors[(r + c) % 2])


def paint_arch(img):
    draw = ImageDraw.Draw(img)
    w, _ = img.size
    draw.rectangle([0, 0, w, ARCH_ROWS * SS], fill=RIM)
    draw.polygon([px(*p) for p in ARCH_OUTER + ARCH_INNER], fill=BLACK)

    # Checkered band along the underside of the beam: the "start line" read.
    checker(draw, -6.3, 6.3, 7.62, 2, 0.2)

    # Livery streaks follow the outer edge from each foot, over the shoulder, onto the beam.
    left = ARCH_OUTER[:3] + [(0.0, ARCH_OUTER[2][1])]
    right = [(x * -1, z) for x, z in left]
    for path, flip in ((left, False), (right, True)):
        # The left path's left-hand side is outside the arch; the mirrored path's is inside.
        s = 1 if flip else -1
        stripe(draw, path, s * 0.22, s * 0.42, 12.6, YELLOW)
        stripe(draw, path, s * 0.48, s * 0.54, 11.0, MAGENTA, taper=1.2)
        stripe(draw, path, s * 0.6, s * 0.63, 9.4, YELLOW, taper=1.0)

    # Thin yellow keyline on the inner edge.
    inner_l = [(-8.2, 0.0), (-7.6, 5.8), (-6.6, 7.0), (6.6, 7.0), (7.6, 5.8), (8.2, 0.0)]
    a = offset_line(inner_l, 0.14)
    b = offset_line(inner_l, 0.2)
    draw.polygon([px(*p) for p in a + b[::-1]], fill=YELLOW)

    # Logo on the beam.
    beam_cx, beam_cz = px(0, 8.34)
    paste_center(img, logo(int(1.0 * ARCH_PPM * SS), width_px=int(11.2 * ARCH_PPM * SS)), beam_cx, beam_cz)

    # Legs: big START reading bottom-to-top, a logo tag low down.
    for sign in (-1, 1):
        foot = ((-9.2 if sign < 0 else 9.2), 0)
        shoulder = ((-8.4 if sign < 0 else 8.4), 6.2)
        lean = math.degrees(math.atan2(shoulder[0] - foot[0], shoulder[1] - foot[1]))
        def on_leg(z):
            t = z / shoulder[1]
            return foot[0] + (shoulder[0] - foot[0]) * t - sign * 0.3, z

        cx, cz = px(*on_leg(3.6))
        word = text_layer('START', CONDENSED, int(0.98 * ARCH_PPM * SS), YELLOW, tracking=int(0.1 * ARCH_PPM * SS))
        paste_center(img, word, cx, cz, angle=90 - lean)

        # Yellow tag panel above the ballast with a black logo.
        y0, y1 = 0.62, 1.52
        poly = []
        for z in (y0, y1):
            t = z / 6.8
            xo = -10.2 + 1.0 * t
            xi = -8.2 + 0.6 * z / 5.8
            poly.append((xo, xi, z))
        (xo0, xi0, _), (xo1, xi1, _) = poly
        pad = 0.24
        quad = [(xo0 + pad, y0), (xi0 - pad + 0.04, y0), (xi1 - pad + 0.04, y1), (xo1 + pad, y1)]
        if sign > 0:
            quad = [(-x, z) for x, z in quad]
        draw.polygon([px(*p) for p in quad], fill=YELLOW)
        tag = logo(int(0.22 * ARCH_PPM * SS), mad=BLACK, cup=BLACK, slashes=MAGENTA, width_px=int(1.3 * ARCH_PPM * SS))
        cx, cz = px(sum(p[0] for p in quad) / 4, (y0 + y1) / 2)
        paste_center(img, tag, cx, cz, angle=-lean)


def paint_flags(img):
    draw = ImageDraw.Draw(img)
    row0 = FLAG_ROW0 * SS
    wide = SIZE[1] * SS - row0
    designs = [(YELLOW, BLACK, MAGENTA), (MAGENTA, WHITE, YELLOW), (BLACK, YELLOW, MAGENTA)]
    for i, (bg, fg, accent) in enumerate(designs):
        x0 = i * FLAG_STEP * SS
        length = FLAG_LEN * FLAG_PPM * SS
        draw.rectangle([x0, row0, x0 + length, row0 + wide], fill=bg)
        # Pole side (v=0, bottom of strip) gets a dark sleeve; accent stripe along the free edge.
        draw.rectangle([x0, row0 + wide * 0.9, x0 + length, row0 + wide], fill=RIM)
        draw.rectangle([x0, row0 + wide * 0.04, x0 + length, row0 + wide * 0.13], fill=accent)
        mad = YELLOW if fg != YELLOW else WHITE
        lock = logo(int(wide * 0.36), mad=fg, cup=fg, slashes=accent if accent != bg else mad, width_px=int(length * 0.8))
        paste_center(img, lock, x0 + length * 0.52, row0 + wide * 0.5)


def main():
    img = Image.new('RGBA', (SIZE[0] * SS, SIZE[1] * SS), RIM + (255,))
    paint_arch(img)
    paint_flags(img)
    img = img.resize(SIZE, Image.LANCZOS).convert('RGB')
    out = os.path.join(os.path.dirname(__file__), '..', 'public', 'models', 'start_arch.png')
    img.save(out)
    print('wrote', os.path.abspath(out))


if __name__ == '__main__':
    main()
