"""Makes the files with the Hindi letters that go with a design: serif, by hand, narrow, and Poppins' own.

  uv run --with fonttools==4.69.1 --with brotli==1.2.1 python scripts/hindi-fonts.py <folder>

The folder holds the files named in SOURCES, from github.com/google/fonts, ofl/<name>,
at commit d50d12f1. All are under the
SIL Open Font License, and none reserves its name.
"""

import hashlib
import sys
from io import BytesIO
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SOURCES = {
    "NotoSerifDevanagari[wdth,wght].ttf": ("noto-serif-devanagari", "1191e07bfeb062d80e252eb85b0eafdfbda1e350707a2a60628668e8f677dbbb"),
    "Kalam-Regular.ttf": ("kalam-regular", "57cecb63d4608019371954274ae1d8c397764debd5b19d4a33c1efa4dc923c0b"),
    "Kalam-Bold.ttf": ("kalam-bold", "2f6576601db015d4f6c08678120277fc8510b98c06e932ce7a6a9cbff4cbdded"),
    "Khand-Bold.ttf": ("khand-bold", "1e166cadaf044765dc41f99386756376d8b648c71e198133653c142a4e9a086e"),
    "Poppins-Medium.ttf": ("poppins-devanagari-medium", "90373e7d838d32468438fc3e152dca0bdb12edcab99ea639f158790b1ba1fd05"),
    "Poppins-Bold.ttf": ("poppins-devanagari-bold", "983676516167748b74de6f4771fb384c664fd913acb8b471122ecacf5da5ea6c"),
    "Poppins-Black.ttf": ("poppins-devanagari-black", "d82aaaf98a9283f9a8edd24e51173337d8eaf09e25cd3d98831f8ec8461748a1"),
}
# The joiners decide which form a letter takes, and the rupee sign fills in for designs that lack it.
LETTERS = [*range(0x0900, 0x0980), 0x20, 0x200C, 0x200D, 0x20B9, 0x25CC]
source = Path(sys.argv[1])
fonts = Path(__file__).resolve().parent.parent / "fonts"

for file, (name, checksum) in SOURCES.items():
    if hashlib.sha256((source / file).read_bytes()).hexdigest() != checksum:
        sys.exit(f"{file} is not the version the files were made from")
    font = TTFont(source / file, recalcTimestamp=False)
    if "fvar" in font:
        whole = BytesIO()
        instantiateVariableFont(font, {"wdth": 100, "wght": (400, 900)}).save(whole)
        # Read again, or the cutter meets glyphs that are gone.
        font = TTFont(whole, recalcTimestamp=False)
    else:
        # Or the Node canvas draws it fatter from 600 on.
        font["OS/2"].usWeightClass = 900
    cutter = subset.Subsetter(subset.Options(hinting=False))
    cutter.populate(unicodes=LETTERS)
    cutter.subset(font)
    font.flavor = "woff2"
    font.save(fonts / f"{name}.woff2")
    print(name, (fonts / f"{name}.woff2").stat().st_size, "bytes")

# The rupee sign of Gloock has hairlines that vanish at the size of a label. Noto Serif draws it instead.
gloock = TTFont(fonts / "gloock.woff2", recalcTimestamp=False)
if 0x20B9 in gloock.getBestCmap():
    cutter = subset.Subsetter(subset.Options(hinting=False, layout_features=["*"], name_IDs=["*"]))
    cutter.populate(unicodes=set(gloock.getBestCmap()) - {0x20B9})
    cutter.subset(gloock)
    gloock.flavor = "woff2"
    gloock.save(fonts / "gloock.woff2")
