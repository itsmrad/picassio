import { MADE } from "./foley/sounds.ts";
import { MOOD } from "./moods.ts";
import { PLACES, PROPS } from "./ready.ts";
import {
  ANIMALS,
  BEARDS,
  DEEDS,
  EXTRAS,
  FEELINGS,
  GROUNDS,
  HAIR,
  HATS,
  INSTRUMENTS,
  MATERIALS,
  MAX_SECONDS,
  MOVES,
  OUTFITS,
  SIZES,
  WEATHER,
} from "./schema.ts";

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
size 0.75 is a child. hair: ${list(HAIR)}. beard: ${list(BEARDS)}. hat (with hatColour): ${list(HATS)}. outfit: ${list(OUTFITS)}. extras: ${list(EXTRAS)}. Also legs, shoes, eyes: colours. look: classic (a small head with a drawn face, the usual one) or big-head (large eyes that stand out).
{"kind":"animal","animal":"wolf","colour":"#5a6270","belly":"#b8bcc4"} animal: ${list(ANIMALS)}.
{"kind":"built","parts":[{"shape":"sphere","size":[1,1.2,1],"at":[0,0.8,0],"colour":"#e87a1f"}],"face":{"at":[0,0.9,0.5],"eye":0.2,"apart":0.5}} for robots, ghosts, anything else. Give it at least six parts, such as ears, arms, feet, and a belly, or it looks poor. A toy is a small figure: a teddy is a bear of size 0.4, a doll a person of size 0.35. shape: box, cylinder, cone, sphere, ring. material: ${list(MATERIALS)}. The foot is at y 0.
Give each one a clear outline and colours of their own. Dress the same person the same way in every scene.

PLACES, by a short name such as bakery
{"from":"shop","mood":"day","people":{"ivy":{"at":[1.4,1.2],"facing":"robot","feeling":"happy"}}}
from, a ready place:
${about(Object.fromEntries(Object.entries(PLACES)))}
Without "from" you build it: inside, room [width,height,depth], wall (wood, plaster, brick, stone, tiles), wallColour, ground (${list(GROUNDS)}), groundColour, props, scatter [{"prop":"tree","count":30,"nearest":7,"farthest":24}]. Both ways you can add props and take ones out by id or name with "without".
mood: ${Object.entries(MOOD)
    .map(([name, { about: is }]) => `${name} (${is})`)
    .join(", ")}. weather: ${list(WEATHER)}.
props: {"prop":"chest","id":"chest","at":[2,0,-1],"turn":20,"size":1,"colour":"#8a5733"}. id only if a shot speaks of it. "built" with parts makes anything.
${about(PROPS)}
people: at [x,z], facing (degrees, 0 is to the viewer and 90 to the right, or a name, "camera", "away"), pose (stand, sit, crouch, lie), feeling (${list(FEELINGS)}), holds (${list(Object.keys(PROPS).filter((p) => PROPS[p]!.held))}), up (height of the floor under them), glow (colour of shining eyes). Keep 1.6 between two people.

SHOTS, in order
{"id":"crash","place":"bakery","seconds":1.8,"only":["ivy"],"people":{"ivy":{"feeling":"surprised"}},"camera":{"on":"ivy","size":"close","angle":25,"move":"push"},"does":[{"who":"ivy","do":"look","to":"counter","at":0.4}],"says":[{"who":"ivy","text":"Not the cake.","at":0.6}],"sounds":[{"sound":"hit-deep","at":0.2,"word":"CRASH","hit":true}]}
people, mood, weather, brightness here change only this shot. "only" names who is there; without it all of the place are. Leave seconds out where somebody speaks: the shot gets as long as their voice.
camera: on (a name, names, or a prop's id; without it everybody), size (${list(SIZES)}; close is head and chest, full is head to foot), angle (0 before the face as they stand when the shot begins, 90 at its left side, 180 behind; for somebody who turns round to us, let them face "away" and use 180), height (low, eye, high, top, or degrees), move (${list(MOVES)}), much (1 is usual), lens (24 to 85), lean, shake, blur. It finds a free view by itself.
does: do is ${list(DEEDS)}. walk and run need "to": [x,z] or a name. point, reach, look, turn take "to". feel takes "feeling". Doors: try-handle, open ("times":0.15 is a crack; "colour" is what is seen behind it, such as "#05060a" for darkness, so put nothing there yourself), close. Lamps: light, dark, flicker.
says: who is one of the cast or narrator. unseen: true when they are heard but not there.
sounds: what people and things do in the picture sounds by itself, at the moment of contact (steps, knocks, claps, doors, handles, falls, lamps), and so does each place. Write only what is not shown, and what needs a word: ${about(MADE).replaceAll("\n", "; ")}; whoosh-soft, whoosh-fast, riser, pop, click, tick, thud-soft, hit-deep, bell, chime, page-turn, paper; or a file. word is drawn large. hit makes the picture shake and everybody jump, and the music is silent before it: use it for the one or two big moments.
film: title, label (small at the top, such as PART 1), shape (9:16, which is right for a short story; 16:9, 1:1, 4:5 when asked), score. At most ${MAX_SECONDS}s.

SCORE, music that is played exactly to the pictures
{"tempo":97,"parts":[{"shot":"start","play":["box","pluck"],"chords":"Dm Bb Gm A","tune":"D5 A5 F5 A5 E5 A5 F5 D5"},{"shot":"crash"},{"shot":"search","play":["strings","heart"],"chords":"Dm Bb","rise":true}]}
A part begins with its shot and goes on until the next. One without chords and tune is silence, which is strong before and after the big moment. chords: one a bar of 4 beats; tune: two notes a beat, - is a rest; both repeat. play: ${list(INSTRUMENTS)}. box (a music box), piano, or marimba (funny) play the tune; pluck, bass, strings, and heart play the chords. loud: 1 is usual. rise grows and breaks off. Write a small tune of your own that fits the story, thin it out while people speak, and bring it back at the end, changed or unfinished.

HOLDING PEOPLE
- Before any shot, decide: one strange rule or fact that is true here; one person, what they want, and what they are bad at; a thing we can see that means something else at the end; the turn that makes the first belief wrong; the last picture.
- The first picture shows a face or somebody in action, near and clear, never a back or an empty room.
- The first line is a claim or an action, never a greeting: "This cake has eaten three bakers." Something is moving in the first picture. By second 4 the viewer asks a question.
- 30 seconds are 9 to 13 shots and 35 to 60 spoken words, 3 to 9 in a line. Lengths differ: most 1.5 to 3.5 seconds, one held longer in near silence before the turn.
- At each cut change the size and the angle. Mix the camera: mostly still, sometimes a slow pan or a crash zoom, and close-ups of things, such as a handle, a lamp, or a bowl. A push only when somebody understands something.
- Each shot shows one thing, and somebody does something in it: first the eyes go there (look), then the body (point, reach, step back), and then another person reacts. Feelings change within a shot (feel).
- When somebody hears or sees something, do not hold on the thing: show it for a second, then the one who notices. The last picture is close enough to read a face.
- After something happens, show the face that reacts, and cut before nothing moves. Each answer brings a new problem.
- The turn in the last third answers the first question. End on a picture that changes what we saw, with one new question.
- Write a new story with people of your own. From a video that the user attached take the pace, sizes, light, colours, and captions, never its people, words, or story.`;
}
