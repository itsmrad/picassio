import { MOOD } from "./moods.ts";
import { PLACES, PROPS } from "./ready.ts";
import {
  ANIMALS,
  BEARDS,
  Camera,
  DEEDS,
  EXTRAS,
  FEELINGS,
  Film,
  GROUNDS,
  HAIR,
  HATS,
  INSTRUMENTS,
  MATERIALS,
  MAX_SECONDS,
  MOVES,
  OUTFITS,
  Person,
  Shot,
  SIZES,
  WEATHER,
} from "./schema.ts";
import { MADE } from "./score.ts";
import { WAYS } from "./ways/index.ts";

/** shortcut: only while films may lack a narration, heads, effects, and hands that hold. Once all have them, keep the texts alone, with the names from the schema. */
const has = (one: { shape: object }, field: string) => field in one.shape;
const HEADED = ` head: a person may have that of an animal or a robot (dog, cat, wolf, fox, bear, rabbit, cow, pig, horse, mouse, bird, monkey, dinosaur, robot); skin is then the colour of the fur. sign: a letter on the chest. Outfits of jobs bring their hat.`;
const SEEN_OVER = ` over: a name, whose shoulder is at the edge while we see "on". glimpse: {"on":"key","at":0.6,"for":0.5}, a fast cut to it and back.`;
const EFFECTS = `effects, of a shot: [{"show":"sign","text":"DAY 12","on":"Friday"}], show is word, sign, earth, splash, smoke, sparks, tears, sweat, speed-lines, zzz, bulb; to: whom it belongs to.
`;
const HANDS = ` Hands: "thing" is what they do it with, the id of a prop or the name of a ready one, and "to" whom or where: {"who":"ivy","do":"give","to":"tom","on":"soup","for":0.8}. pick-up and take put it in the hand, also for the next shots; give, throw, put-down, pour need it there. dig and bury at a point. climb, hide, peek, trip go with "to".`;
const SPOKEN =
  " Leave seconds out where somebody speaks: the shot gets as long as their voice. With shorter seconds the line runs on over the cuts, into the next shots.";
const NARRATION = `
narration, of the film: [{"who":"narrator","text":"The bridge is closed. The troll has a cold."},{"who":"ivy","text":"I brought *soup*."}], one part for each change of speaker, in whole sentences. *This* is stressed. It is spoken over all shots, and a shot then has no says and no seconds, but "on", the exact words it begins with, in their order: "on":"The troll". A deed or a sound may have "on" too, to happen on a word of its shot. pause: silence before a part. pace, of the film: words a minute.`;

/** What a scene can be made of, for a model that writes one. Kept short, because it is read each time. */
export function kitText(): string {
  const list = (names: Iterable<string>) => [...names].join(", ");
  const about = (all: Record<string, { about: string }>) =>
    Object.entries(all)
      .map(([name, one]) => `${name}: ${one.about}`)
      .join("\n");
  return `A scene has cast, places, and shots. Lengths are in blocks: a grown person is 3 high. x goes right, y up, z towards the viewer. The back wall of a room is at z -3. Times are seconds from the start of the shot.

CAST, by a short name such as ivy
{"kind":"person","size":1.05,"skin":"#8d5a3b","hair":"curls","hairColour":"#2a1d18","outfit":"apron","top":"#2f8f83","trim":"#f2c14e","extras":["glasses"]}
size 0.75 is a child. hair: ${list(HAIR)}. beard: ${list(BEARDS)}. hat (with hatColour): ${list(HATS)}. outfit: ${list(OUTFITS)}. extras: ${list(EXTRAS)}. Also legs, shoes, eyes: colours. look: classic (a small head with a drawn face, the usual one) or big-head (large eyes that stand out).${has(Person, "head") ? HEADED : ""}
{"kind":"animal","animal":"wolf","colour":"#5a6270","belly":"#b8bcc4"} animal: ${list(ANIMALS)}.
{"kind":"built","parts":[{"shape":"sphere","size":[1,1.2,1],"at":[0,0.8,0],"colour":"#e87a1f"}],"face":{"at":[0,0.9,0.5],"eye":0.2,"apart":0.5}} for robots, ghosts, anything else. Give it six parts or more. A toy is a small figure: a teddy is a bear of size 0.4. shape: box, cylinder, cone, sphere, ring. material: ${list(MATERIALS)}. The foot is at y 0.
Give each one a clear outline and colours of their own.

PLACES, by a short name such as bakery
{"from":"shop","mood":"day","people":{"ivy":{"at":[1.4,1.2],"facing":"robot","feeling":"happy"}}}
from, a ready place:
${about(Object.fromEntries(Object.entries(PLACES)))}
Without "from" you build it: inside, room [width,height,depth], wall (wood, plaster, brick, stone, tiles), wallColour, ground (${list(GROUNDS)}), groundColour, props, scatter [{"prop":"tree","count":30,"nearest":7,"farthest":24}]. Both ways you can add props and take ones out by id or name with "without".
mood: ${Object.entries(MOOD)
    .map(([name, { about: is }]) => `${name} (${is})`)
    .join(", ")}. weather: ${list(WEATHER)}.
props: {"prop":"chest","id":"chest","at":[2,0,-1],"turn":20,"size":1,"colour":"#8a5733"}. id only if a shot speaks of it.
${about(PROPS)}
people: at [x,z], facing (degrees, 0 is to the viewer and 90 to the right, or a name, "camera", "away"), pose (stand, sit, crouch, lie), feeling (${list(FEELINGS)}), holds (${list(Object.keys(PROPS).filter((p) => PROPS[p]!.held))}), up (height of the floor under them), glow (colour of shining eyes). Keep 1.6 between two people, and let nobody stand where a table or a counter is. Whomever they face has to be in the shot too.

SHOTS, in order
{"id":"crash","place":"bakery","seconds":1.8,"only":["ivy"],"people":{"ivy":{"feeling":"surprised"}},"camera":{"on":"ivy","size":"close","angle":25,"move":"push"},"does":[{"who":"ivy","do":"look","to":"counter","at":0.4}],"says":[{"who":"ivy","text":"Not the cake.","at":0.6}],"sounds":[{"sound":"hit-deep","at":0.2,"word":"CRASH","hit":true}]}
people, mood, weather, brightness here change only this shot. "only" names who is there; without it all are.${has(Film, "narration") ? NARRATION : SPOKEN}
camera: on (a name, names, or a prop's id; without it everybody), size (${list(SIZES)}; close is head and chest, full is head to foot), angle (0 before the face as they stand when the shot begins, 90 at its left side, 180 behind; for somebody who turns round to us, face "away" and 180), height (low, eye, high, top, or degrees), move (${list(MOVES)}), much (1 is usual), lens (24 to 85), lean, shake, blur.${has(Camera, "over") ? SEEN_OVER : " It does not follow a jump or somebody who grows: take wide for those."} It finds a free view by itself.
does: do is ${list(DEEDS)}. walk and run need "to": [x,z] or a name. point, reach, look, turn take "to". feel takes "feeling". Doors: try-handle, open ("times":0.15 is a crack; "colour" is what is seen behind it, such as "#05060a"), close. Lamps: light, dark, flicker.${DEEDS.some((deed) => (deed as string) === "give") ? HANDS : ""}
${has(Shot, "effects") ? EFFECTS : ""}says: who is one of the cast or narrator. unseen: heard but not there.
sounds, one for each thing that touches or hits something: ${about(MADE).replaceAll("\n", "; ")}; whoosh-soft, whoosh-fast, riser, pop, click, tick, thud-soft, hit-deep, bell, chime, page-turn, paper; or a file. word is drawn large. hit shakes the picture and everybody, after a silence: for one or two big moments.
film: title, label (small at the top, such as PART 1), shape (9:16 is usual; 16:9, 1:1, 4:5), score. At most ${MAX_SECONDS}s.

SCORE, music that is played exactly to the pictures
{"tempo":97,"parts":[{"shot":"start","play":["box","pluck"],"chords":"Dm Bb Gm A","tune":"D5 A5 F5 A5 E5 A5 F5 D5"},{"shot":"crash"},{"shot":"search","play":["strings","heart"],"chords":"Dm Bb","rise":true}]}
A part begins with its shot and goes on until the next. One without chords and tune is silence. chords: one a bar of 4 beats; tune: two notes a beat, - is a rest; both repeat. play: ${list(INSTRUMENTS)}. The first three play the tune, the others the chords. box is a music box, marimba is funny. loud: 1 is usual. rise grows and breaks off. Write a small tune of your own, thin while people speak, and bring it back at the end, changed.

WAYS OF TELLING. Choose one first, and read it with scene_kit and "way" before you write a word.
${about(WAYS)}`;
}
