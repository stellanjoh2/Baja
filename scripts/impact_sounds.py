"""Packs the truck's metal hits into one file, public/sounds/impacts.opus, with src/impactSoundMap.js saying where each one
starts, and makes the loop of a truck grinding along a wall, public/sounds/metal-grind.opus.
The takes come from ElevenLabs and are in originals/sounds/impacts (name-take.mp3).

To drop or swap a take, change its numbers in PICKS and run:  python3 scripts/impact_sounds.py
Every hit comes out equally loud. How loud each one plays is set in src/impactSound.js. Needs numpy and imageio_ffmpeg.
"""
import subprocess
from pathlib import Path

import imageio_ffmpeg
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TAKES = ROOT / 'originals/sounds/impacts'
SOUNDS = ROOT / 'public/sounds'
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
RATE = 48000
# Loudest 50 ms of every hit (RMS), and the highest peak allowed. Pushed into a soft ceiling, so hits are dense.
LOUD = 0.42
PEAK = 0.95
# Bite over the engines: this many dB more above this many Hz.
BITE = (5, 2000)
# Silence between two hits, in seconds, so none is heard in its neighbour.
GAP = 0.1

# name: (takes, as a number or a whole file name, longest length in seconds, where it starts as a share of its loudest)
PICKS = {
    # Two trucks touching.
    'tap': ([1, 2, 3, 4], 0.35, 0.1),
    # Panels crunch.
    'hit': ([1, 2, 3, 4], 0.6, 0.1),
    # A ram at speed, with glass and bits flying off (SHARDS).
    'smash': (['glass-3', 'glass-4', 'smash-1', 'smash-3'], 1.7, 0.1),
    # Stone, rock or a barrier.
    'wall': ([1, 2, 3, 4], 0.6, 0.1),
    # Sides tearing past each other.
    'scratch': ([1, 2, 3, 4], 0.7, 0.35),
}

# Breaking glass over each smash, as the crash takes are dull on their own: one take each, only what is above this many
# Hz, this loud (loudest 50 ms, RMS), and this many seconds after the crunch starts.
SHARDS = ['shards-1', 'shards-2', 'shards-3', 'shards-4']
SHARDS_FROM = 1800
SHARDS_LOUD = 0.3
SHARDS_LATE = 0.02

# The grind: a steady stretch of one take, from this second on, under the bright scrape the game had before.
GRIND = ('grind-2', 0.3)
SCRAPE = SOUNDS / 'wall-scrape.opus'
# That scrape repeats after 1.9 s, and has 0.1 s of itself again at each end. The grind does the same with twice the length.
PAD = int(0.1 * RATE)
SCRAPE_LOOP = int(1.9 * RATE)
BLEND = int(0.3 * RATE)
# How loud each layer is (RMS).
BODY = 0.23
EDGE = 0.17


def load(path):
    raw = subprocess.run([FFMPEG, '-v', 'error', '-i', path, '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def save(path, x):
    subprocess.run([FFMPEG, '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', '80k', path],
                   input=x.astype(np.float32).tobytes(), check=True)


def envelope(x, seconds):
    n = int(seconds * RATE)
    return np.sqrt(np.convolve(x ** 2, np.ones(n) / n, 'same'))


def bite(x):
    db, hz = BITE
    spectrum = np.fft.rfft(x, len(x) * 2)
    f = np.fft.rfftfreq(len(x) * 2, 1 / RATE)
    lift = (f / hz) ** 2 / (1 + (f / hz) ** 2)
    return np.fft.irfft(spectrum * (1 + (10 ** (db / 20) - 1) * lift))[:len(x)]


def cut(x, longest, start):
    # From just before it gets loud.
    env = envelope(x, 0.004)
    first = np.flatnonzero(env > env.max() * start)[0]
    return x[max(0, first - int(0.002 * RATE)):][:int(longest * RATE)].copy()


def shards(take, longest):
    x = load(TAKES / f'{take}.mp3')
    f = np.fft.rfftfreq(len(x) * 2, 1 / RATE)
    x = np.fft.irfft(np.fft.rfft(x, len(x) * 2) * (f / SHARDS_FROM) ** 4 / (1 + (f / SHARDS_FROM) ** 4))[:len(x)]
    x = cut(x, longest, 0.2)
    return x * SHARDS_LOUD / envelope(x, 0.05).max()


def make(take, longest, start, glass=None):
    x = cut(bite(load(TAKES / f'{take}.mp3')), longest, start)
    if glass:
        x *= LOUD / envelope(x, 0.05).max()
        late = int(SHARDS_LATE * RATE)
        bits = shards(glass, longest)[:len(x) - late]
        x[late:late + len(bits)] += bits
    fade = len(x) // 2
    x[-fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 2
    rise = int(0.001 * RATE)
    x[:rise] *= np.linspace(0, 1, rise)
    # The soft ceiling takes some of the loudness back, so close in on it.
    gain = LOUD / envelope(x, 0.05).max()
    for _ in range(8):
        out = np.tanh(x * gain / PEAK) * PEAK
        gain *= LOUD / envelope(out, 0.05).max()
    return np.tanh(x * gain / PEAK) * PEAK


def even(x, level):
    return x * level / np.maximum(envelope(x, 0.25), 1e-3)


def grind():
    take, start = GRIND
    n = SCRAPE_LOOP * 2
    body = even(bite(load(TAKES / f'{take}.mp3')), BODY)[int(start * RATE):][:n + BLEND]
    assert len(body) == n + BLEND, 'the take is too short for the loop'
    # What comes after the end fades out over the start, so the loop has no seam.
    k = np.linspace(0, np.pi / 2, BLEND)
    loop = body[:n].copy()
    loop[:BLEND] = body[:BLEND] * np.sin(k) + body[n:] * np.cos(k)
    edge = load(SCRAPE)[PAD:PAD + SCRAPE_LOOP]
    assert len(edge) == SCRAPE_LOOP
    loop += np.tile(edge * EDGE / np.sqrt(np.mean(edge ** 2)), 2)
    loop = np.tanh(loop)
    save(SOUNDS / 'metal-grind.opus', np.concatenate([loop[-PAD:], loop, loop[:PAD]]))


def main():
    gap = np.zeros(int(GAP * RATE))
    sheet, spots, at = [], [], 0
    for name, (takes, longest, start) in PICKS.items():
        row = []
        for i, pick in enumerate(takes):
            take = pick if isinstance(pick, str) else f'{name}-{pick}'
            x = make(take, longest, start, SHARDS[i] if name == 'smash' else None)
            sheet += [x, gap]
            row.append(f'[{at / RATE:.4f}, {len(x) / RATE:.4f}]')
            at += len(x) + len(gap)
        spots.append(f"  {name}: [{', '.join(row)}],")
    save(SOUNDS / 'impacts.opus', np.concatenate(sheet))
    (ROOT / 'src/impactSoundMap.js').write_text(
        '// Made by scripts/impact_sounds.py: where each take of each metal hit is in public/sounds/impacts.opus, [start, length] in seconds.\n'
        'export const IMPACT_SOUNDS = {\n' + '\n'.join(spots) + '\n}\n')
    grind()
    print(f'{at / RATE:.1f} s of hits')


main()
