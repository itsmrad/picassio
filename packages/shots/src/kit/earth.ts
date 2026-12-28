import { worldAt } from "@picassio/graphics/world";
import * as THREE from "three";

/** From the flat map of the drawings back to longitude and latitude, in degrees. */
const degrees = ({ x, y }: { x: number; y: number }) => ({
  lon: (x * 180) / Math.PI,
  lat: (((Math.atan(Math.exp(-y / 1.25)) - Math.PI / 4) / 0.4) * 180) / Math.PI,
});

/** A point on a ball of this size, turned as the map in `earthMap` lies on it. */
export function onEarth(lon: number, lat: number, size = 1): THREE.Vector3 {
  const [a, b] = [((90 - lat) * Math.PI) / 180, ((lon + 180) * Math.PI) / 180];
  return new THREE.Vector3(
    -size * Math.sin(a) * Math.cos(b),
    size * Math.cos(a),
    size * Math.sin(a) * Math.sin(b),
  );
}

/** The real land of the earth, to wrap around a ball. */
export function earthMap({ sea = "#06263f", land = "#2f7d5b", edge = "#8fe3b4" } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1024;
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = sea;
  pen.fillRect(0, 0, 2048, 1024);
  pen.fillStyle = land;
  pen.strokeStyle = edge;
  pen.lineWidth = 1.5;
  for (const { shapes } of worldAt(400).countries)
    for (const { rings } of shapes)
      for (const shift of [0, -2048]) {
        pen.beginPath();
        for (const ring of rings)
          for (const [i, point] of ring.entries()) {
            const { lon, lat } = degrees(point);
            const x = ((lon + 180) / 360) * 2048 + shift;
            const y = ((90 - lat) / 180) * 1024;
            if (i) pen.lineTo(x, y);
            else pen.moveTo(x, y);
          }
        pen.fill("evenodd");
        pen.stroke();
      }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}
