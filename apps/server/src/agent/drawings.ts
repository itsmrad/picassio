import { createCanvas } from "@napi-rs/canvas";
import { drawGraphic, endsOfSteps, type GraphicSpec } from "@picassio/graphics";
import { registerFonts } from "@picassio/render/node";

/** How to make a video of which nothing is there yet. Said when it is needed, so other chats do not pay for it. */
export const ALL_FROM_NOTHING = `HOW TO MAKE A WHOLE VIDEO FROM NOTHING
1. Write all its lines before you make anything. The first says the most surprising thing, or asks the question, in at most 9 words: no greeting, no title. Then a new fact or a turn every 3 to 5 seconds, each because of the one before. The last line answers the first. One idea for each line, 3 to 9 plain words that somebody would say aloud. Only what you are sure of. What scientists still argue about gets a "may" or "probably".
2. Show it. Most of the video is the template drawing, 3 or 4 steps in each, and a line of yours for each step. Draw the thing that the line is about, and let happen to it what the line says: "it fades" fades, "it grows" grows, "twice as big" stands beside something half as big. Take one hero through the whole film, such as the same sleeper, coin, or shark, drawn in the same way each time. Whole things that anybody knows at once, large, built from 8 to 30 shapes with a light and a dark side. Not symbols, not boxes with words.
3. Another template only where a number, a map, or a comparison is the point, at most once in three. Never a list of points on a page.
4. One theme that suits the subject. Let the sky, the size of things, and the place change from drawing to drawing.
5. You get a picture of the steps of each drawing. Look at it as a stranger would: can you tell what it is without the words? Is something cut off, too small, floating, or in front of something it should be behind? Then change it before you go on.
6. At the end add quiet music that suits it with library_sound, and set the length that was asked for.`;

const HEIGHT = 420;

/** What a drawing looks like near the end of each of its steps, side by side in one small picture. */
export function stepPicture(
  spec: GraphicSpec,
  shot: { width: number; height: number; durationMs: number },
) {
  registerFonts();
  const times = endsOfSteps(spec, shot.durationMs);
  const scale = HEIGHT / shot.height;
  const width = Math.round(shot.width * scale);
  const gap = 8;
  const sheet = createCanvas(times.length * (width + gap) - gap, HEIGHT);
  const all = sheet.getContext("2d");
  times.forEach((localMs, i) => {
    const one = createCanvas(width, HEIGHT);
    const ctx = one.getContext("2d");
    ctx.scale(scale, scale);
    drawGraphic(ctx as unknown as CanvasRenderingContext2D, spec, { ...shot, localMs });
    all.drawImage(one, i * (width + gap), 0);
  });
  return {
    mime: "image/jpeg",
    data: sheet.toBuffer("image/jpeg"),
    caption: "How it looks near the end of each step, from left to right:",
  };
}
