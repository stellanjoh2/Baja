"""Prints the optical kerning table for the big messages (KERN in src/callouts.js), measured on the letter shapes:
League Gothic itself kerns almost no capital pairs. For each pair it takes the mean gap between the two letters over
their height and closes half of what it has beyond a pair of straight stems (NN).

Run: python3 scripts/optical_kerning.py <LeagueGothic release folder>/static/TTF/LeagueGothic-CondensedItalic.ttf
Needs pillow and numpy.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

EM = 1000
SIZE_ADJUST = 1.35  # public/fonts/fonts.css
DEEP = 0.11 * EM  # an opening deeper than this looks no wider
font = ImageFont.truetype(sys.argv[1], EM)

def sides(ch):
    im = Image.new('L', (EM, 1500))
    ImageDraw.Draw(im).text((200, 1100), ch, font=font, fill=255, anchor='ls')
    a = np.asarray(im)[1100 - 730:1100] > 128
    ink = a.any(1)
    left = np.where(ink, a.argmax(1) - 200, 9999)
    right = np.where(ink, EM - 1 - a[:, ::-1].argmax(1) - 200, -9999)
    return left, right, font.getlength(ch)

S = {c: sides(c) for c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'}

def gap(a, b):
    g = S[a][2] - S[a][1] + S[b][0]
    return np.minimum(g, g.min() + DEEP).mean(), g.min()

straight, _ = gap('N', 'N')
groups = {}
for a in S:
    for b in S:
        mean, least = gap(a, b)
        # Never closer than the outline allows.
        close = min((mean - straight) / 2, least - 0.012 * EM)
        step = round(close * SIZE_ADJUST / EM / 0.01)
        if step >= 3:  # less can't be seen
            groups.setdefault(step, []).append(a + b)
for step in sorted(groups):
    print(f"  [{-step / 100:.2f}, '{' '.join(groups[step])}'],")
