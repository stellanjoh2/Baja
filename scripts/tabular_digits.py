"""Makes public/fonts/BounceDigits-*.woff: League Gothic's ten digits, all the same width, so running numbers
(race time, speed) don't jitter. League Gothic has no tabular figures of its own.
Renamed because its license (OFL) reserves the original name for unchanged files.

Run: python3 scripts/tabular_digits.py <LeagueGothic release folder>/static/TTF     (needs fonttools)
"""
import sys
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

OUT = Path(__file__).resolve().parent.parent / 'public/fonts'
for cut in ('CondensedItalic', 'Italic'):
    font = TTFont(Path(sys.argv[1]) / f'LeagueGothic-{cut}.ttf')
    options = subset.Options()
    options.layout_features = []
    options.drop_tables += ['GPOS', 'GDEF', 'DSIG']
    sub = subset.Subsetter(options)
    sub.populate(text='0123456789')
    sub.subset(font)
    cmap, hmtx, glyf = font.getBestCmap(), font['hmtx'], font['glyf']
    names = [cmap[ord(d)] for d in '0123456789']
    widest = max(hmtx[n][0] for n in names)
    for n in names:
        width, left = hmtx[n]
        shift = (widest - width) // 2
        glyf[n].coordinates.translate((shift, 0))
        glyf[n].recalcBounds(glyf)
        hmtx[n] = (widest, left + shift)
    for record in list(font['name'].names):
        if record.nameID in (1, 3, 4, 6, 16):
            sep = '' if record.nameID == 6 else ' '
            font['name'].setName(f'Bounce{sep}Digits{"-" if record.nameID == 6 else " "}{cut}', record.nameID,
                                 record.platformID, record.platEncID, record.langID)
    font.flavor = 'woff'
    font.save(OUT / f'BounceDigits-{cut}.woff')
    print(cut, widest)
