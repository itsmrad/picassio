/** One shape as a frame drew it: what kind it is, and where on the frame. */
interface Drawn {
  kind: string;
  x: number;
  y: number;
}

/** Notes every shape drawn on `ctx` in `drawn`, and draws it as usual. */
export function watchShapes(ctx: CanvasRenderingContext2D) {
  const drawn: Drawn[] = [];
  let points: [number, number][] = [];
  const note = (kind: string, at: [number, number][]) => {
    if (!at.length) return;
    const { a, b, c, d, e, f } = ctx.getTransform();
    const x = at.reduce((sum, p) => sum + p[0], 0) / at.length;
    const y = at.reduce((sum, p) => sum + p[1], 0) / at.length;
    drawn.push({ kind: `${kind} ${at.length}`, x: a * x + c * y + e, y: b * x + d * y + f });
  };
  const watched = new Proxy(ctx, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      return (...args: number[]) => {
        const [x = 0, y = 0, w = 0, h = 0] = args;
        if (key === "beginPath") points = [];
        else if (key === "moveTo" || key === "lineTo" || key === "arc" || key === "ellipse")
          points.push([x, y]);
        else if (key === "quadraticCurveTo" || key === "bezierCurveTo")
          points.push([args.at(-2)!, args.at(-1)!]);
        else if (key === "rect" || key === "roundRect") points.push([x + w / 2, y + h / 2]);
        else if (key === "fillRect") note("box", [[x + w / 2, y + h / 2]]);
        else if (key === "fill" || key === "stroke") note(key, points);
        return value.apply(target, args);
      };
    },
    set: (target, key, value) => Reflect.set(target, key, value),
  });
  return { watched, drawn };
}

/** The share of shapes that stand where nothing like them stood in the frame before. */
export function strangers(before: Drawn[], now: Drawn[], near: number): number {
  const known = Map.groupBy(before, (shape) => shape.kind);
  const lost = now.filter(
    ({ kind, x, y }) =>
      !known.get(kind)?.some((old) => Math.abs(old.x - x) < near && Math.abs(old.y - y) < near),
  );
  return lost.length / Math.max(now.length, 1);
}
