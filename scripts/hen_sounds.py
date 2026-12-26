"""Packs the hens' recordings into one file, public/sounds/hens.opus, with src/henSoundMap.js saying where each one starts.
The takes come from ElevenLabs and are in originals/sounds/hens (name-take.mp3).

To drop or swap a take, change PICKS and run:  python3 scripts/hen_sounds.py
Every take comes out equally loud. How loud each kind plays is set in src/henSound.js. Needs numpy and imageio_ffmpeg.
"""
import subprocess
from pathlib import Path

import imageio_ffmpeg
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TAKES = ROOT / 'originals/sounds/hens'
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
RATE = 48000
# Loudest 50 ms of every take (RMS), and the highest peak allowed, met with a soft ceiling.
LOUD = 0.3
PEAK = 0.95
# Silence between two takes, in seconds.
GAP = 0.1
# A take starts and ends where it passes this share of its loudest.
EDGE = 0.06

PICKS = {
    'cluck': ['soft-1', 'soft-2', 'soft-3', 'soft-4', 'curious-1', 'curious-2', 'curious-3', 'curious-4'],
    'startled': ['startled-1', 'startled-2', 'startled-3', 'startled-4', 'panic-1', 'panic-2', 'panic-3', 'panic-4'],
    'flap': ['flap-1', 'flap-2', 'flap-3', 'flap-4'],
}


def envelope(x, seconds):
    n = int(seconds * RATE)
    return np.sqrt(np.convolve(x ** 2, np.ones(n) / n, 'same'))


def make(take):
    raw = subprocess.run([FFMPEG, '-v', 'error', '-i', TAKES / f'{take}.mp3', '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32).astype(np.float64)
    env = envelope(x, 0.01)
    loud = np.flatnonzero(env > env.max() * EDGE)
    x = x[max(0, loud[0] - int(0.005 * RATE)):loud[-1] + int(0.03 * RATE)].copy()
    rise, fall = int(0.003 * RATE), int(0.03 * RATE)
    x[:rise] *= np.linspace(0, 1, rise)
    x[-fall:] *= np.linspace(1, 0, fall)
    gain = LOUD / envelope(x, 0.05).max()
    for _ in range(8):
        out = np.tanh(x * gain / PEAK) * PEAK
        gain *= LOUD / envelope(out, 0.05).max()
    return np.tanh(x * gain / PEAK) * PEAK


gap = np.zeros(int(GAP * RATE))
sheet, rows, at = [], [], 0
for name, takes in PICKS.items():
    row = []
    for take in takes:
        x = make(take)
        sheet += [x, gap]
        row.append(f'[{at / RATE:.4f}, {len(x) / RATE:.4f}]')
        at += len(x) + len(gap)
    rows.append(f"  {name}: [{', '.join(row)}],")
subprocess.run([FFMPEG, '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', '64k',
                ROOT / 'public/sounds/hens.opus'], input=np.concatenate(sheet).astype(np.float32).tobytes(), check=True)
(ROOT / 'src/henSoundMap.js').write_text(
    '// Made by scripts/hen_sounds.py: where each take is in public/sounds/hens.opus, [start, length] in seconds.\n'
    'export const HEN_SOUNDS = {\n' + '\n'.join(rows) + '\n}\n')
print(f'{at / RATE:.1f} s of hens')
