"""Cuts the Chinese, Japanese, and Korean files in fonts/ into slices, so that a browser loads only
those with letters it needs. Run it again after east-fonts.py.

  uv run --with fonttools==4.69.1 --with brotli==1.2.1 python scripts/slice-fonts.py <folder>

The folder holds the lists named in LISTS, which put letters that are used together in one slice.
"""

import hashlib
import io
import re
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

# From github.com/googlefonts/nam-files at commit 533d5583, slices/<name>_default.txt. Apache License 2.0.
LISTS = {
    "sc": ("simplified-chinese.txt", "cd022036048744a478b2d261131a90400bacbb9098b83efd0360f1e44122c2c1"),
    "tc": ("traditional-chinese.txt", "7fed53a1c91c1852d1cb43211d03d5001ad288ab86396b2fc1552ffd026c8f8e"),
    "jp": ("japanese.txt", "3032f27de94485ab2885c14b927b35d12e31a281ad4eb287b9ec28fe45b8509d"),
    "kr": ("korean.txt", "100b9a96251ce947eb4475e84a94de9d12ef6cd4b2662f516f2c42014e64807b"),
}
render = Path(__file__).resolve().parent.parent
folder = render / "fonts/slices"
# A smaller slice is not worth a request of its own.
FEWEST, REST = 20, 100
PART = 12


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def kerned(font):
    """Letters whose distance depends on their neighbour. The browser forgets it between two files."""
    glyphs = set()
    for lookup in font["GPOS"].table.LookupList.Lookup if "GPOS" in font else []:
        for table in lookup.SubTable:
            table = getattr(table, "ExtSubTable", table)
            if type(table).__name__ != "PairPos":
                sys.exit(f"Cannot slice {type(table).__name__}")
            glyphs |= set(table.Coverage.glyphs)
            if table.Format == 1:
                glyphs |= {pair.SecondGlyph for each in table.PairSet for pair in each.PairValueRecord}
            else:
                glyphs |= set(table.ClassDef2.classDefs)
    if "GSUB" in font and font["GSUB"].table.LookupList and font["GSUB"].table.LookupList.Lookup:
        sys.exit("Cannot slice letters that join")
    return {code for code, glyph in font.getBestCmap().items() if glyph in glyphs}


def groups(font, listed):
    left = set(font.getBestCmap())
    found = []
    for wanted in [kerned(font), *listed]:
        group = wanted & left
        if len(group) >= FEWEST:
            found.append(sorted(group))
            left -= group
    rest = sorted(left)
    return found + [rest[i : i + REST] for i in range(0, len(rest), REST)]


def ranges(codes):
    parts, first = [], codes[0]
    for code, following in zip(codes, [*codes[1:], None]):
        if following != code + 1:
            parts.append(f"U+{first:X}" + (f"-{code:X}" if code > first else ""))
            first = following
    return ",".join(parts)


def saved(font):
    file = io.BytesIO()
    font.save(file)
    return file


def subset_of(file, codes):
    font = TTFont(file, lazy=True, recalcTimestamp=False)
    cutter = subset.Subsetter(subset.Options(hinting=False, layout_features=["kern"]))
    cutter.populate(unicodes=codes)
    cutter.subset(font)
    return font


def cut(region):
    name, wanted = LISTS[region]
    path = Path(sys.argv[1]) / name
    if sha256(path) != wanted:
        sys.exit(f"{name} is not the version the slices were made from")
    listed = [
        {int(code) for code in re.findall(r"codepoints: (\d+)", part)}
        for part in path.read_text().split("subsets {")[1:]
    ]
    whole = TTFont(render / f"fonts/noto-sans-{region}.woff2", recalcTimestamp=False)
    widths = {code: whole["hmtx"][glyph] for code, glyph in whole.getBestCmap().items()}
    whole.flavor = None
    plain = saved(whole).getvalue()
    everything = groups(whole, listed)
    lines = []
    for start in range(0, len(everything), PART):
        # Opening the whole file for each slice takes ten times as long.
        part = subset_of(io.BytesIO(plain), {code for codes in everything[start : start + PART] for code in codes})
        plain_part = saved(part).getvalue()
        for i, codes in enumerate(everything[start : start + PART], start):
            font = subset_of(io.BytesIO(plain_part), codes)
            if any(font["hmtx"][glyph] != widths[code] for code, glyph in font.getBestCmap().items()):
                sys.exit(f"{region} {i} has other widths than the whole file")
            font.flavor = "woff2"
            file = f"{region}-{i}.woff2"
            font.save(folder / file)
            lines.append(f'  ["{ranges(codes)}", new URL("../../fonts/slices/{file}", import.meta.url)],')
    (render / f"src/slices/{region}.ts").write_text(
        "// Made by scripts/slice-fonts.py.\n\n"
        "/** The letters in each slice, and its file. */\n"
        "export const SLICES: [letters: string, file: URL][] = [\n" + "\n".join(lines) + "\n];\n"
    )
    print(region, len(lines), "slices,", sum(f.stat().st_size for f in folder.glob(f"{region}-*")), "bytes")


def main():
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir()
    (render / "src/slices").mkdir(exist_ok=True)
    with ProcessPoolExecutor(2) as pool:
        list(pool.map(cut, LISTS))
    # A test compares this with the files, so that nobody makes new files and forgets the slices.
    shutil.copy(render / "fonts/noto-sans-east.sha256", folder / "cut-from.sha256")


if __name__ == "__main__":
    main()
