import { writeFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { render } from "./node.ts";
import { SCENES } from "./scenes.ts";

/** Puts every test scene on one picture to look at: node test/sheet.ts <out.png> [name part] */
const [, , out = "sheet.png", part = ""] = process.argv;
const scenes = SCENES.filter((s) => s.name.includes(part));
const [cellWidth, cellHeight, columns] = [480, 480, Math.min(4, scenes.length)];
const sheet = createCanvas(cellWidth * columns, cellHeight * Math.ceil(scenes.length / columns));
const ctx = sheet.getContext("2d");
ctx.fillStyle = "#888888";
ctx.fillRect(0, 0, sheet.width, sheet.height);
scenes.forEach((scene, i) => {
  const frame = render(scene.doc, scene.timeMs, 1920);
  const [x, y] = [(i % columns) * cellWidth, Math.floor(i / columns) * cellHeight];
  const size = Math.min((cellWidth - 8) / frame.width, (cellHeight - 24) / frame.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(frame, x + 4, y + 20, frame.width * size, frame.height * size);
  ctx.fillStyle = "#000000";
  ctx.font = "14px Inter";
  ctx.fillText(scene.name, x + 4, y + 15);
});
writeFileSync(out, sheet.toBuffer("image/png"));
