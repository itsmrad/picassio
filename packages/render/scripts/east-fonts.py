"""Makes the Chinese, Japanese, and Korean font files, and src/east-letters.ts, which says what is in them.

  uv run --with fonttools --with brotli python scripts/east-fonts.py <folder>

The folder holds NotoSansSC.ttf, NotoSansTC.ttf, NotoSansJP.ttf, and NotoSansKR.ttf (the variable
fonts in github.com/google/fonts, under ofl/) and Unihan.zip (unicode.org, under Public/17.0.0/ucd/).
"""

import base64
import re
import sys
import zipfile
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

source = Path(sys.argv[1])
package = Path(__file__).resolve().parent.parent
FIRST, LAST = 0x4E00, 0x9FFF

unihan = zipfile.ZipFile(source / "Unihan.zip")
unihan = "".join(unihan.read(name).decode() for name in unihan.namelist())


def listed(field, value=""):
    found = re.findall(rf"^U\+(\w+)\t{field}\t{value}", unihan, re.M)
    return {code for code in (int(c, 16) for c in found) if FIRST <= code <= LAST}


def decoded(encoding, rows):
    pairs = (bytes([row, cell]) for row in rows for cell in range(0x40, 0xFF))
    text = "".join(pair.decode(encoding, "ignore") for pair in pairs)
    return {ord(c) for c in text if FIRST <= ord(c) <= LAST}


def span(first, last):
    return set(range(first, last + 1))


# The letters each place teaches and uses, not every letter ever written: that would be 25 MB.
CANTONESE = "佢係冇冚凹刁劏咁咗咩咪哋唔唞唥啱啲喎喐喥喺嗌嗮嗰嗱嘅嘈嘞嘢嘥嘩噃噉噏噚嚟嚿孭孻屙嬲屎幪悭慳戙抌拎拃捽掂掅掟揦揸揼搣搲搵摙摷撳擝攞攰攣晏晒枱氹渧煲煀瓹畀痾瘀瞓睇睺瞌瞓砵脷腍膶舂菢蚊蝕衰諗諸趷踎蹺躝邊鎅閂閪靚韞餸骲鬧鬈鵪黐齋"
HAN = {
    "sc": listed("kTGH") | decoded("gb2312", range(0xB0, 0xF8)),
    "tc": decoded("big5", range(0xA4, 0xC7)) | listed("kHKGlyph") | set(map(ord, CANTONESE)),
    "jp": decoded("shift_jis", range(0x88, 0xEB)) | listed("kJoyoKanji") | listed("kJinmeiyoKanji"),
    "kr": set(),
}
# Every range here must be complete in its font. fonts.ts lists the same ranges.
SIGNS = span(0x3000, 0x3003) | span(0x3005, 0x3020) | span(0xFF01, 0xFF5E)
OTHER = {
    "sc": SIGNS,
    "tc": SIGNS | span(0x3105, 0x3129),
    "jp": SIGNS | span(0x3041, 0x3096) | span(0x309B, 0x30FF) | span(0xFF61, 0xFF9F),
    "kr": SIGNS | span(0x3131, 0x318E) | span(0xAC00, 0xD7A3),
}

lines = []
for region in HAN:
    font = TTFont(source / f"NotoSans{region.upper()}.ttf")
    has = set(font.getBestCmap())
    if missing := OTHER[region] - has:
        sys.exit(f"{region} lacks {' '.join(map(hex, sorted(missing)))}")
    han = HAN[region] & has
    options = subset.Options(flavor="woff2", hinting=False, layout_features=["ccmp", "kern"])
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=han | OTHER[region])
    cutter.subset(font)
    font.flavor = "woff2"
    out = package / f"fonts/noto-sans-{region}.woff2"
    font.save(out)
    bits = bytearray((LAST - FIRST + 1) // 8)
    for code in han:
        bits[(code - FIRST) >> 3] |= 1 << ((code - FIRST) & 7)
    if han:
        lines.append(f'  {region}: "{base64.b64encode(bits).decode()}",')
    print(region, len(HAN[region]), "wanted,", len(han), "in the font,", out.stat().st_size, "bytes")

(package / "src/east-letters.ts").write_text(
    "/** Made by scripts/east-fonts.py: one bit for each letter from U+4E00, set when the font has it. */\n"
    "export const HAN = {\n" + "\n".join(lines) + "\n};\n"
)
