"""Makes the Chinese, Japanese, and Korean font files, and src/east-letters.ts, which says what is in them.

  uv run --with fonttools==4.69.1 --with brotli==1.2.1 python scripts/east-fonts.py <folder>

The folder holds the files named in SOURCES. The same sources and versions make the same files, byte for
byte: `shasum -c noto-sans-east.sha256` in fonts/ checks them.
"""

import base64
import hashlib
import re
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

# The fonts are version 2.004-H2, from github.com/google/fonts, ofl/notosans<region>/NotoSans<REGION>[wght].ttf
# at these commits: sc a85815a4, tc 3be1884c, jp 66a36c8c, kr b38c5c93.
# Unihan is from unicode.org/Public/17.0.0/ucd/.
SOURCES = {
    "NotoSansSC.ttf": "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da",
    "NotoSansTC.ttf": "864727d210d54f2537bbe23b3a839436c3992af72de9322af5270897246bd44f",
    "NotoSansJP.ttf": "c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f",
    "NotoSansKR.ttf": "194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252",
    "Unihan.zip": "f7a48b2b545acfaa77b2d607ae28747404ce02baefee16396c5d2d7a8ef34b5e",
}
REGIONS = ["sc", "tc", "jp", "kr"]
source = Path(sys.argv[1])
fonts = Path(__file__).resolve().parent.parent / "fonts"
FIRST, LAST = 0x4E00, 0x9FFF


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def span(first, last):
    return set(range(first, last + 1))


def decoded(encoding, first_row, last_row):
    pairs = (bytes([row, cell]) for row in span(first_row, last_row) for cell in range(0x40, 0xFF))
    return {ord(c) for pair in pairs for c in pair.decode(encoding, "ignore")}


def is_han(code):
    return 0x3400 <= code <= LAST or 0xF900 <= code <= 0xFAFF or code >= 0x20000


# The letters each place teaches and uses, not every letter ever written: that would be 25 MB.
# Spoken Cantonese, and fish and places in Hong Kong.
CANTONESE = "㗎㩒𨋢𠝹𡃁𢫏𥄫𠹌𠺢鰂鱲佢係冇冚凹刁劏咁咗咩咪哋唔唞唥啱啲喎喐喥喺嗌嗮嗰嗱嘅嘈嘞嘢嘥嘩噃噉噏噚嚟嚿孭孻屙嬲屎幪悭慳戙抌拎拃捽掂掅掟揦揸揼搣搲搵摙摷撳擝攞攰攣晏晒枱氹渧煲煀瓹畀痾瘀瞓睇睺瞌瞓砵脷腍膶舂菢蚊蝕衰諗諸趷踎蹺躝邊鎅閂閪靚韞餸骲鬧鬈鵪黐齋"
# In family and given names, but in none of the lists.
NAMES = {"sc": "", "tc": "堃喆峯栢衞邨珮燊犇淼", "jp": "𠮷濵﨟桒𣘺𥔎嵜栁槗", "kr": ""}


def han_letters():
    unihan = zipfile.ZipFile(source / "Unihan.zip")
    unihan = "".join(unihan.read(name).decode() for name in unihan.namelist())

    def listed(field):
        return {int(code, 16) for code in re.findall(rf"^U\+(\w+)\t{field}\t", unihan, re.M)}

    han = {
        "sc": listed("kTGH") | decoded("gb2312", 0xB0, 0xF7),
        "tc": decoded("cp950", 0xA4, 0xF9) | listed("kHKGlyph") | set(map(ord, CANTONESE)),
        "jp": decoded("cp932", 0x88, 0xFC) | listed("kJoyoKanji") | listed("kJinmeiyoKanji"),
    }
    # Korean text takes its Han letters from the Traditional Chinese font. These are only the rest.
    korean = decoded("cp949", 0xCA, 0xFD) | listed("kKoreanName")
    # Its second copies of some letters are left out: `composed` in src/fonts.ts swaps them.
    han["kr"] = korean - han["sc"] - han["tc"] - han["jp"] - span(0xF900, 0xFAFF)
    return {r: set(filter(is_han, han[r])) | set(map(ord, NAMES[r])) for r in REGIONS}


def signs():
    """Signs such as ℃, ⑩, ㈱, and ￥, which people type in every region and Inter lacks."""
    typed = decoded("gb2312", 0xA1, 0xA9) | decoded("cp950", 0xA1, 0xA3)
    typed |= decoded("cp932", 0x81, 0x87) | decoded("cp949", 0xA1, 0xA8)
    typed |= span(0x2100, 0x218F) | span(0x2460, 0x24FF) | span(0x3200, 0x33FF) | span(0xFFE0, 0xFFE6)
    drawn = [fonts / f"{name}.woff2" for name in ("inter", "noto-sans-symbols", "noto-color-emoji")]
    for path in drawn:
        typed -= set(TTFont(path).getBestCmap())
    for region in REGIONS:
        typed &= set(TTFont(source / f"NotoSans{region.upper()}.ttf", lazy=True).getBestCmap())
    ranges = span(0x2000, 0x2BFF) | span(0x3200, 0x33FF) | span(0xFE30, 0xFE6F) | span(0xFFE0, 0xFFE6)
    return typed & ranges


# Every range here must be complete in its font. src/east.ts lists the same ranges.
SHARED = span(0x3000, 0x3003) | span(0x3005, 0x3020) | span(0xFF01, 0xFF5E)
OTHER = {
    "sc": SHARED,
    "tc": SHARED | span(0x3105, 0x3129),
    "jp": SHARED | span(0x3041, 0x3096) | span(0x309B, 0x30FF) | span(0xFF61, 0xFF9F),
    "kr": SHARED | span(0x3131, 0x318E) | span(0xAC00, 0xD7A3),
}


def make(region, wanted, extra):
    """Writes one font file and returns the Han letters in it."""
    font = TTFont(source / f"NotoSans{region.upper()}.ttf", recalcTimestamp=False)
    has = set(font.getBestCmap())
    if missing := OTHER[region] - has:
        sys.exit(f"{region} lacks {' '.join(map(hex, sorted(missing)))}")
    options = subset.Options(flavor="woff2", hinting=False, layout_features=["ccmp", "kern"])
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=(wanted & has) | OTHER[region] | extra)
    cutter.subset(font)
    font.flavor = "woff2"
    out = fonts / f"noto-sans-{region}.woff2"
    font.save(out)
    print(region, len(wanted), "wanted,", len(wanted & has), "in the font,", out.stat().st_size, "bytes")
    return wanted & has


def text(codes):
    return "".join(map(chr, sorted(codes)))


def main():
    for name, wanted in SOURCES.items():
        if sha256(source / name) != wanted:
            sys.exit(f"{name} is not the version the files were made from")
    han, extra = han_letters(), signs()
    with ProcessPoolExecutor(2) as pool:
        made = list(pool.map(make, REGIONS, [han[r] for r in REGIONS], [extra] * len(REGIONS)))

    common, rare = [], []
    for region, letters in zip(REGIONS, made):
        bits = bytearray((LAST - FIRST + 1) // 8)
        for code in letters & span(FIRST, LAST):
            bits[(code - FIRST) >> 3] |= 1 << ((code - FIRST) & 7)
        common.append(f'  {region}: "{base64.b64encode(bits).decode() if letters else ""}",')
        rare.append(f'  {region}: "{text(letters - span(FIRST, LAST))}",')
    (fonts.parent / "src/east-letters.ts").write_text(
        "// Made by scripts/east-fonts.py.\n\n"
        "/** One bit for each letter from U+4E00 to U+9FFF, set when the font has it. */\n"
        "export const HAN = {\n" + "\n".join(common) + "\n};\n\n"
        "/** The Han letters in each font outside that range. */\n"
        "export const MORE_HAN = {\n" + "\n".join(rare) + "\n};\n\n"
        "/** Signs that all four fonts have, and Inter lacks. */\n"
        f'export const SIGNS =\n  "{text(extra)}";\n'
    )
    files = [f"noto-sans-{region}.woff2" for region in REGIONS]
    sums = "".join(f"{sha256(fonts / name)}  {name}\n" for name in files)
    (fonts / "noto-sans-east.sha256").write_text(sums)


if __name__ == "__main__":
    main()
