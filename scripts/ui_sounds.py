"""Packs the interface sounds into one file for the game: public/sounds/ui.opus, with src/uiSoundMap.js saying where
each one starts. The takes come from ElevenLabs and are in originals/sounds/ui (four or more of each, name-take.mp3).

To swap a sound for another take, change its number in PICKS and run:  python3 scripts/ui_sounds.py
Every sound comes out equally loud. How loud each one plays is set in src/uiSound.js. Needs numpy and imageio_ffmpeg.
"""
import subprocess
from pathlib import Path

import imageio_ffmpeg
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TAKES = ROOT / 'originals/sounds/ui'
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
RATE = 48000
# Loudest 50 ms of every sound (RMS), and the highest peak allowed.
LOUD = 0.2
PEAK = 0.9
# Silence between two sounds, in seconds, so none is heard in its neighbour.
GAP = 0.1
# Sounds with their top taken off: nothing much above this many Hz, and a softer start.
SOFT = {'hover': 700}

# name: (take, longest length in seconds, notes). notes: the take played at these speeds, one after the other, as
# (speed, seconds until the next note). One speed alone just moves the pitch.
PICKS = {
    'hover': ('hover-7', 0.07, [(0.24, 0)]),
    'confirm': ('confirm-2', 0.6, None),
    'select': ('select-6', 0.32, None),
    'back': ('back-7', 0.3, [(3, 0.075), (2, 0)]),
    'on': ('on-1', 0.12, None),
    'off': ('on-1', 0.16, [(0.67, 0)]),
    'tick': ('tick-7', 0.06, None),
    'pause': ('pause-4', 0.45, None),
    'resume': ('resume-2', 0.35, None),
    'wipe': ('wipe-3', 0.8, None),
    'card': ('card-2', 0.2, None),
    'rankUp': ('rank-up-3', 0.5, None),
    'rankDown': ('rank-down-2', 0.5, None),
    'callout': ('callout-2', 0.6, None),
    'reward': ('reward-4', 0.6, None),
    'lap': ('lap-3', 0.95, None),
    'fail': ('fail-3', 0.6, None),
    'warn': ('warn-5', 0.5, None),
    'count': ('count-6', 0.4, None),
    'go': ('go-2', 0.9, None),
    'full': ('full-1', 0.5, None),
    'slam': ('slam-4', 0.5, None),
    'ding': ('ding-2', 0.6, None),
    'win': ('win-4', 1.8, None),
    'finish': ('finish-4', 1.4, None),
    'out': ('out-3', 1.4, None),
    'join': ('join-2', 0.6, None),
    'chat': ('chat-1', 0.2, None),
}


def load(take):
    raw = subprocess.run([FFMPEG, '-v', 'error', '-i', TAKES / f'{take}.mp3', '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def envelope(x, seconds):
    n = int(seconds * RATE)
    return np.sqrt(np.convolve(x ** 2, np.ones(n) / n, 'same'))


def at_speed(x, speed):
    return np.interp(np.arange(0, len(x) - 1, speed), np.arange(len(x)), x)


def trim(x, longest):
    # From just before the first sound to where it has died away, with a short fade at each end.
    env = envelope(x, 0.004)
    heard = np.flatnonzero(env > env.max() * 0.02)
    x = x[max(0, heard[0] - int(0.002 * RATE)):heard[-1] + 1]
    n = int(longest * RATE)
    fade = min(len(x), n) // 4 if len(x) > n else min(len(x) // 4, int(0.02 * RATE))
    x = x[:n].copy()
    x[-fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 2
    rise = int(0.001 * RATE)
    x[:rise] *= np.linspace(0, 1, rise)
    return x


def soften(x, hz):
    # A gentle low-pass, and a rise of 8 ms in place of the click.
    spectrum = np.fft.rfft(x, len(x) * 2)
    f = np.fft.rfftfreq(len(x) * 2, 1 / RATE)
    x = np.fft.irfft(spectrum / (1 + (f / hz) ** 4))[:len(x)]
    rise = int(0.008 * RATE)
    x[:rise] *= np.sin(np.linspace(0, np.pi / 2, rise)) ** 2
    return x


def make(name, take, longest, notes):
    x = load(take)
    if notes:
        parts, at = [], 0
        for speed, wait in notes:
            part = trim(at_speed(x, speed), longest)
            parts.append((int(at * RATE), part, int(wait * RATE)))
            at += wait
        out = np.zeros(max(start + len(part) for start, part, _ in parts))
        for start, part, wait in parts:
            if wait:
                # A note makes way for the next one.
                part = part[:wait + int(0.02 * RATE)]
                tail = int(0.02 * RATE)
                part[-tail:] *= np.linspace(1, 0, tail)
            out[start:start + len(part)] += part
        x = out
    x = trim(x, longest)
    if name in SOFT:
        x = soften(x, SOFT[name])
    x = x * LOUD / envelope(x, 0.05).max()
    # Soft at the top, so a sharp click can be as loud as the rest.
    return np.tanh(x / PEAK) * PEAK


def main():
    gap = np.zeros(int(GAP * RATE))
    sheet, spots, at = [], [], 0
    for name, pick in PICKS.items():
        x = make(name, *pick)
        sheet += [x, gap]
        spots.append(f'  {name}: [{at / RATE:.4f}, {len(x) / RATE:.4f}],')
        at += len(x) + len(gap)
    out = ROOT / 'public/sounds/ui.opus'
    subprocess.run([FFMPEG, '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', '80k', out],
                   input=np.concatenate(sheet).astype(np.float32).tobytes(), check=True)
    (ROOT / 'src/uiSoundMap.js').write_text(
        '// Made by scripts/ui_sounds.py: where each interface sound is in public/sounds/ui.opus, [start, length] in seconds.\n'
        'export const UI_SOUNDS = {\n' + '\n'.join(spots) + '\n}\n')
    print(f'{len(PICKS)} sounds, {at / RATE:.1f} s, {out.stat().st_size / 1024:.0f} KB')


main()
