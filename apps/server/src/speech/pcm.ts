/** Sound as one channel of 16-bit numbers. */
export interface Pcm {
  samples: Int16Array;
  rate: number;
}

export function toWav({ samples, rate }: Pcm): Buffer {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export const fromBytes = (bytes: Buffer, rate: number): Pcm => ({
  // A copy, because the numbers must start at an even address.
  samples: new Int16Array(new Uint8Array(bytes.subarray(0, bytes.length & ~1)).buffer),
  rate,
});

export function join(parts: Pcm[]): Pcm {
  const samples = new Int16Array(parts.reduce((n, p) => n + p.samples.length, 0));
  let at = 0;
  for (const part of parts) {
    samples.set(part.samples, at);
    at += part.samples.length;
  }
  return { samples, rate: parts[0]!.rate };
}

export const lengthMs = ({ samples, rate }: Pcm) => (samples.length / rate) * 1000;

/** Cuts sound into parts of up to `maxSeconds`, each at the quietest moment near its end. */
export function splitAtQuiet({ samples, rate }: Pcm, maxSeconds: number): Pcm[] {
  const max = maxSeconds * rate;
  const window = Math.floor(rate / 5);
  const parts: Pcm[] = [];
  let start = 0;
  while (samples.length - start > max) {
    let quietest = Number.POSITIVE_INFINITY;
    let cut = start + max;
    for (let at = start + Math.floor(max * 0.6); at + window <= start + max; at += window / 2) {
      let loudness = 0;
      for (let i = at; i < at + window; i++) loudness += Math.abs(samples[Math.floor(i)]!);
      if (loudness < quietest) {
        quietest = loudness;
        cut = Math.floor(at + window / 2);
      }
    }
    parts.push({ samples: samples.subarray(start, cut), rate });
    start = cut;
  }
  parts.push({ samples: samples.subarray(start), rate });
  return parts;
}
