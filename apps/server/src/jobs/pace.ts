/** Before this much time and work, a guess would only jump around. */
const LEAST_MS = 8000;
const LEAST_PART = 0.04;

/** Measures how fast work goes, and says from that how long the rest takes. */
export class Pace {
  private first: { at: number; part: number } | undefined;
  private last = 0;

  /** In milliseconds. Null while nobody can know. `part` goes from 0 to 1. */
  left(part: number, now = Date.now()): number | null {
    // Work that begins again, or did not begin at 0, is measured from where it begins.
    if (!this.first || part < this.last) this.first = { at: now, part };
    this.last = part;
    const [took, done] = [now - this.first.at, part - this.first.part];
    if (took < LEAST_MS || done < LEAST_PART) return null;
    return Math.round((took / done) * (1 - part));
  }
}
