import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";

/** The letters a WOFF2 file has, read from its `cmap` table. */
export function lettersIn(file: URL): Set<number> {
  const bytes = readFileSync(file);
  let at = 48;
  const length = () => {
    let value = 0;
    for (let byte = 0x80; byte & 0x80; ) {
      byte = bytes[at++]!;
      value = value * 128 + (byte & 0x7f);
    }
    return value;
  };
  let start = 0;
  let cmap = -1;
  for (let left = bytes.readUInt16BE(12); left > 0; left--) {
    const flags = bytes[at++]!;
    const tag = flags & 63;
    if (tag === 63) at += 4;
    // cmap is the first of the known tables, and glyf and loca, the 11th and 12th, are stored smaller.
    if (tag === 0) cmap = start;
    const version = flags >> 6;
    const size = length();
    const smaller = tag === 10 || tag === 11 ? version !== 3 : version !== 0;
    start += smaller ? length() : size;
  }
  const table = brotliDecompressSync(bytes.subarray(at, at + bytes.readUInt32BE(20))).subarray(
    cmap,
  );
  const found = new Set<number>();
  for (let i = 0; i < table.readUInt16BE(2); i++) {
    const map = table.subarray(table.readUInt32BE(4 + i * 8 + 4));
    const format = map.readUInt16BE(0);
    if (format === 12) {
      for (let g = 0; g < map.readUInt32BE(12); g++) {
        const [first, last] = [map.readUInt32BE(16 + g * 12), map.readUInt32BE(20 + g * 12)];
        for (let code = first; code <= last; code++) found.add(code);
      }
    } else if (format === 4) {
      const segments = map.readUInt16BE(6);
      for (let s = 0; s < segments; s += 2) {
        const last = map.readUInt16BE(14 + s);
        const first = map.readUInt16BE(16 + segments + s);
        const offsetAt = 16 + segments * 3 + s;
        const offset = map.readUInt16BE(offsetAt);
        for (let code = first; code <= last && code < 0xffff; code++) {
          const glyph = offset ? map.readUInt16BE(offsetAt + offset + (code - first) * 2) : 1;
          if (glyph) found.add(code);
        }
      }
    }
  }
  return found;
}
