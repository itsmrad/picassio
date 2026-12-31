import * as THREE from "three";
// The same numbers on every render worker: never Math.random in a scene.
export function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const mix = (a, b, t) => a + (b - a) * t;

// Tiling noise: r = soft clouds, g = fine grain, b = cell edges (caustics, skin pores).
export function noiseTexture(size = 256, seed = 7) {
  const rnd = seeded(seed),
    data = new Uint8Array(size * size * 4);
  const grid = (n) => {
    const g = Float32Array.from({ length: n * n }, rnd);
    return (x, y) => {
      const fx = x * n,
        fy = y * n,
        ix = Math.floor(fx),
        iy = Math.floor(fy);
      const s = (v) => v * v * (3 - 2 * v),
        u = s(fx - ix),
        v = s(fy - iy),
        at = (a, b) => g[(b % n) * n + (a % n)];
      return mix(mix(at(ix, iy), at(ix + 1, iy), u), mix(at(ix, iy + 1), at(ix + 1, iy + 1), u), v);
    };
  };
  const o = [4, 8, 16, 32, 64].map(grid);
  const N = 9,
    pts = Array.from({ length: N * N }, () => [rnd(), rnd()]);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size,
        k = (y * size + x) * 4;
      data[k] = 255 * (o[0](u, v) * 0.5 + o[1](u, v) * 0.3 + o[2](u, v) * 0.2);
      data[k + 1] = 255 * (o[3](u, v) * 0.55 + o[4](u, v) * 0.45);
      let d1 = 9,
        d2 = 9;
      const cx = Math.floor(u * N),
        cy = Math.floor(v * N);
      for (let j = -1; j < 2; j++)
        for (let i = -1; i < 2; i++) {
          const p = pts[((cy + j + N) % N) * N + ((cx + i + N) % N)];
          const d = Math.hypot(cx + i + p[0] - u * N, cy + j + p[1] - v * N);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) d2 = d;
        }
      data[k + 2] = 255 * clamp01(1 - (d2 - d1) * 1.6);
      data[k + 3] = 255 * clamp01(1 - d1 * 1.5);
    }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
