"""Packs the beach ball's bloops and the yachts' horns into one file, public/sounds/beach.opus, with src/beachSoundMap.js
saying where each one starts. The takes come from ElevenLabs and are in originals/sounds/ball and originals/sounds/horn.

To drop or swap a take, change BLOOPS or HORNS and run:  python3 scripts/beach_sounds.py
All bloops come out equally loud, and so do the horns. How loud they play is set in src/juice.js. Needs numpy and imageio_ffmpeg.
"""
import subprocess
from pathlib import Path

import imageio_ffmpeg
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TAKES = ROOT / 'originals/sounds'
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
RATE = 48000
# The highest peak allowed, met with a soft ceiling. Silence between two sounds (s).
PEAK = 0.95
GAP = 0.1

# Loudest 50 ms of a ball hit (RMS).
BALL_LOUD = 0.42
# Each hit: the bloop, how fast it plays (lower is a bigger ball), and the rubbery thump under it.
BLOOPS = [('bloop-1', 1.0, 'ball-1'), ('bloop-2', 0.72, 'ball-3'), ('bloop-3', 0.72, 'ball-4'), ('bloop-4', 0.68, 'ball-1')]
# How loud the thump is against the bloop, and nothing of it below this many Hz: only rumble.
THUMP = 0.55
THUMP_FROM = 70

# The same for a horn, one for each yacht in src/yachtHorn.js: the take and how fast it plays. They were recorded at about 107 Hz.
HORN_LOUD = 0.34
HORNS = [('horn-4', 0.75), ('horn-1', 0.68)]


def load(path):
    raw = subprocess.run([FFMPEG, '-v', 'error', '-i', path, '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def envelope(x, seconds):
    n = int(seconds * RATE)
    return np.sqrt(np.convolve(x ** 2, np.ones(n) / n, 'same'))


def paced(x, rate):
    return np.interp(np.arange(0, len(x) - 1, rate), np.arange(len(x)), x)


def trim(x, edge):
    loud = np.flatnonzero(envelope(x, 0.004) > envelope(x, 0.004).max() * edge)
    return x[max(0, loud[0] - int(0.002 * RATE)):loud[-1] + int(0.03 * RATE)].copy()


def finish(x, loudness):
    rise, fall = int(0.002 * RATE), int(0.04 * RATE)
    x[:rise] *= np.linspace(0, 1, rise)
    x[-fall:] *= np.linspace(1, 0, fall)
    gain = loudness / envelope(x, 0.05).max()
    # The soft ceiling takes some of the loudness back, so close in on it.
    for _ in range(8):
        out = np.tanh(x * gain / PEAK) * PEAK
        gain *= loudness / envelope(out, 0.05).max()
    return np.tanh(x * gain / PEAK) * PEAK


def ball(bloop, rate, thump):
    top = trim(paced(load(TAKES / f'ball/{bloop}.mp3'), rate), 0.05)
    low = load(TAKES / f'ball/{thump}.mp3')
    f = np.fft.rfftfreq(len(low) * 2, 1 / RATE)
    low = trim(np.fft.irfft(np.fft.rfft(low, len(low) * 2) * (f / THUMP_FROM) ** 4 / (1 + (f / THUMP_FROM) ** 4))[:len(low)], 0.05)
    x = np.zeros(max(len(top), len(low)))
    x[:len(top)] += top / envelope(top, 0.05).max()
    x[:len(low)] += low / envelope(low, 0.05).max() * THUMP
    return finish(x, BALL_LOUD)


def horn(take, rate):
    return finish(trim(paced(load(TAKES / f'horn/{take}.mp3'), rate), 0.02), HORN_LOUD)


gap = np.zeros(int(GAP * RATE))
sheet, rows, at = [], [], 0
for name, sounds in {'ball': [ball(*b) for b in BLOOPS], 'horn': [horn(*h) for h in HORNS]}.items():
    row = []
    for x in sounds:
        sheet += [x, gap]
        row.append(f'[{at / RATE:.4f}, {len(x) / RATE:.4f}]')
        at += len(x) + len(gap)
    rows.append(f"  {name}: [{', '.join(row)}],")
subprocess.run([FFMPEG, '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', '80k',
                ROOT / 'public/sounds/beach.opus'], input=np.concatenate(sheet).astype(np.float32).tobytes(), check=True)
(ROOT / 'src/beachSoundMap.js').write_text(
    '// Made by scripts/beach_sounds.py: where each sound is in public/sounds/beach.opus, [start, length] in seconds.\n'
    'export const BEACH_SOUNDS = {\n' + '\n'.join(rows) + '\n}\n')
print(f'{at / RATE:.1f} s')
