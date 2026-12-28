import { createCanvas } from "@napi-rs/canvas";
import { drawGraphic, endsOfSteps, type GraphicSpec } from "@picassio/graphics";
import { registerFonts } from "@picassio/render/node";

/** How to make a video of which nothing is there yet. Said when it is needed, so other chats do not pay for it. */
export const ALL_FROM_NOTHING = `HOW TO MAKE A WHOLE VIDEO FROM NOTHING
1. Write all its lines before you make anything. The first says the most surprising thing, or asks the question, in at most 9 words: no greeting, no title. Then a new fact or a turn every 3 to 5 seconds, each because of the one before. The last line answers the first. One idea for each line, 3 to 9 plain words that somebody would say aloud. Only what you are sure of. What scientists still argue about gets a "may" or "probably".
2. Open in the middle of something that happens, never on words, a title, or a thing that stands still. In the first second the subject itself moves large through the picture: the whale swims through the bedroom, the coin falls, the shark turns towards us. If somebody covered the words, would a stranger ask what is going on?
3. Every line is shown by a picture of the thing itself, with the template drawing, 3 or 4 steps in each and a line for each step. What the line says happens to it, and things act on each other: the whale swims in and lifts the bed, the alarm slams down and the dream bursts, she lunges at the pieces. In each step at least two things move: one does the deed (in, out, go, act, into, then), another reacts. "Not", "never", "off", and "less" are shown too: the light goes out, the lid stays shut, the thing bounces off. One hero goes through the whole film and looks the same each time: use the same figure in the same colour, or copy your own shapes word for word. One surprise comes between second 7 and 12, and the last drawing goes back to the first picture, changed.
4. Change the shot from drawing to drawing and inside each: all of the place, then close on a face or a hand, then inside the thing, from above, or very small in a large space. Another place, sky, or time of day in each drawing. Two drawings with the same thing in the same spot look like one that got stuck.
5. The colours and what stands around come from the subject: the sea has light from above, bubbles, and weed, a city has windows. Take another theme than the last time.
6. Another template only where a number, a map, or a comparison is the point, once in a film at most, never first, and never a list of points on a page.
7. You get two pictures of each step with its words. Judge each as a stranger would: do they show what the words say, or the opposite? Can you tell what it is without the words? Is something cut off, small, floating, or behind the wrong thing? Then change it before you go on.
8. When all drawings are there, call speak_drawings: a voice reads the lines and the pictures follow it. A film without a voice is not finished. Then add quiet music that suits it with library_sound. The words are read aloud at about 2.6 a second, so 40 seconds are 95 to 105 words in all, in 11 to 14 lines.`;

const HEIGHT = 380;

/** What a drawing looks like in the middle and at the end of each of its steps, in one small picture. */
export function stepPicture(
  spec: GraphicSpec,
  shot: { width: number; height: number; durationMs: number },
) {
  registerFonts();
  const ends = endsOfSteps(spec, shot.durationMs);
  const scale = HEIGHT / shot.height;
  const width = Math.round(shot.width * scale);
  const gap = 8;
  const sheet = createCanvas(ends.length * (width + gap) - gap, HEIGHT * 2 + gap);
  const all = sheet.getContext("2d");
  ends.forEach((end, i) => {
    const begin = ends[i - 1] ?? 0;
    [begin + Math.min(900, (end - begin) * 0.4), end].forEach((localMs, row) => {
      const one = createCanvas(width, HEIGHT);
      const ctx = one.getContext("2d");
      ctx.scale(scale, scale);
      drawGraphic(ctx as unknown as CanvasRenderingContext2D, spec, { ...shot, localMs });
      all.drawImage(one, i * (width + gap), row * (HEIGHT + gap));
    });
  });
  const steps = spec.content.steps as { say?: string }[];
  const said = steps.map(({ say }, i) => `${i + 1} ${say ? JSON.stringify(say) : "no words"}`);
  return {
    mime: "image/jpeg",
    data: sheet.toBuffer("image/jpeg"),
    caption: `The steps from left to right, above as each one happens, below at its end: ${said.join(", ")}. Does each show what its words say, and not the opposite?`,
  };
}
