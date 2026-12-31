import * as THREE from "three";

/**
 * A picture that lies on a thing: a label, a screen, a sign. `draw(pen, t)` paints it, `wide` by `high` points.
 * It is painted again when its letters are there, and for each second if `draw` asks for one.
 */
export function print(prints, wide, high, draw) {
  const paper = new OffscreenCanvas(wide, high);
  const pen = paper.getContext("2d");
  const texture = new THREE.CanvasTexture(paper);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  let painted;
  prints.push((t) => {
    // Letters that nothing on the page shows yet come a little later.
    const now = `${draw.length > 1 ? t : 0} ${document.fonts.status}`;
    if (now === painted) return;
    painted = now;
    pen.reset();
    draw(pen, t);
    texture.needsUpdate = true;
  });
  return texture;
}
