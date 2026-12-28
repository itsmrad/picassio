import { DEED_KINDS } from "./deeds/table.ts";
import { MADE } from "./foley/sounds.ts";
import { momentsText } from "./moments.ts";
import { MOOD } from "./moods.ts";
import { PLACES, PROPS } from "./ready.ts";
import {
  ANIMALS,
  BEARDS,
  DEEDS,
  EFFECTS,
  EXTRAS,
  FEELINGS,
  GROUNDS,
  HAIR,
  HATS,
  HEADS,
  INSTRUMENTS,
  MATERIALS,
  MAX_SECONDS,
  MOVES,
  OUTFITS,
  SIZES,
  WEATHER,
} from "./schema.ts";
import { WAYS } from "./ways/index.ts";

/** Sneaking is still read as walking, so no story leans on it. */
const { sneak: _, ...TOLD_DEEDS } = DEED_KINDS;

/** What a scene can be made of, for a model that writes one. Kept short, because it is read each time. */
export function kitText(): string {
  const list = (names: Iterable<string>) => [...names].join(", ");
  const about = (all: Record<string, { about: string }>) =>
    [...Map.groupBy(Object.entries(all), ([, one]) => one.about)]
      .map(([is, same]) => `${list(same.map(([name]) => name))}: ${is}`)
      .join("\n");
  return `A scene has cast (at most 16), places, and shots (at most 12 of the cast in each). Lengths are in blocks: a grown person is 3 high. x goes right, y up, z towards the viewer. The back wall of a room is at z -3. Times are seconds from the start of the shot.

CAST, by a short name such as ivy
{"kind":"person","size":1.05,"skin":"#8d5a3b","hair":"curls","hairColour":"#2a1d18","outfit":"apron","top":"#2f8f83","trim":"#f2c14e","extras":["glasses"]}
size 0.75 is a child. hair: ${list(HAIR)}. beard: ${list(BEARDS)}. hat (with hatColour): ${list(HATS)}. outfit: ${list(OUTFITS)}. extras: ${list(EXTRAS)}. head: ${list(HEADS)}: an animal that walks on two legs and wears clothes. sign: a letter on the chest. Also legs, shoes, eyes: colours. look: classic (a small head with a drawn face, the usual one) or big-head (large eyes that stand out). What you leave out goes with the outfit.
{"kind":"animal","animal":"wolf","colour":"#5a6270","belly":"#b8bcc4"} animal: ${list(ANIMALS)}.
{"kind":"built","parts":[{"shape":"sphere","size":[1,1.2,1],"at":[0,0.8,0],"colour":"#e87a1f"}],"face":{"at":[0,0.9,0.5],"eye":0.2,"apart":0.5}} for robots, ghosts, anything else. Give it at least six parts, such as ears, arms, feet, and a belly, or it looks poor. A toy is a small figure: a teddy is a bear of size 0.4, a doll a person of size 0.35. shape: box, cylinder, cone, sphere, ring. material: ${list(MATERIALS)}. The foot is at y 0.
Give each one a clear outline and colours of their own. A thing is a prop, not one of the cast, also when you build it. Dress the same person the same way in every scene.

PLACES, by a short name such as bakery
{"from":"shop","mood":"day","people":{"ivy":{"at":[1.4,1.2],"facing":"robot","feeling":"happy"}}}
from, a ready place:
${about(PLACES)}
Without "from" you build it: inside, room [width,height,depth], wall (wood, plaster, brick, stone, tiles), wallColour, ground (${list(GROUNDS)}), groundColour, props, scatter [{"prop":"tree","count":30,"nearest":7,"farthest":24}]. Both ways you can add props, take ones out by id or name with "without", and set crowd: how many others are there (0 is nobody). words: {"sign":"SOUP"} writes on the signs of a ready place, by the names above.
mood: ${Object.entries(MOOD)
    .map(([name, { about: is }]) => `${name} (${is})`)
    .join(", ")}. weather: ${list(WEATHER)}.
props: {"prop":"chest","id":"chest","at":[2,0,-1],"turn":20,"size":1,"colour":"#8a5733"}. id only if a shot speaks of it. "built" with parts makes anything.
${about(PROPS)}
people: at [x,z], facing (degrees, 0 is to the viewer and 90 to the right, or a name, "camera", "away"), pose (stand, sit, crouch, lie), feeling (${list(FEELINGS)}), holds (${list(Object.keys(PROPS).filter((p) => PROPS[p]!.held))}), up (height of the floor under them), size (times as large as in the cast; it stays so, as after grow, so never put one person into the cast twice), glow (colour of shining eyes). Keep 1.6 between two people, and let nobody stand where a table or a counter is. They may face somebody whom the shot leaves out.

SHOTS, in order
{"id":"crash","place":"bakery","on":"The troll","only":["ivy"],"people":{"ivy":{"feeling":"surprised"}},"camera":{"on":"ivy","size":"close","angle":25,"move":"push"},"does":[{"who":"ivy","do":"pick-up","thing":"book","on":"has"}],"effects":[{"show":"word","text":"-1","to":"ivy","on":"cold"}],"sounds":[{"sound":"hit-deep","at":0.2,"word":"CRASH","hit":true}]}
narration, of the film: [{"who":"narrator","text":"The bridge is closed. The troll has a cold."},{"who":"ivy","text":"I brought *soup*."}], one part for each change of speaker, in whole sentences. *This* is stressed. It is spoken over all shots. A shot then has no says and no seconds, but "on": the exact words it begins with, in their order. A deed, a sound, or an effect has "on" too: a word of its shot, on which the hand touches, the thing falls, the word appears. pause: silence before a part. pace, of the film: words a minute.
people, mood, weather, brightness here change only this shot. "only" names who is there; without it all of the place are.
camera: on (a name, names, or a prop's id; without it everybody), size (${list(SIZES)}; close is head and chest, full is head to foot, place, the usual one, is who acts and those near; for a true far view use wide on a point), angle (0 before the face as they stand when the shot begins, 90 at its left side, 180 behind; for somebody who turns round to us, let them face "away" and use 180), height (low, eye, high, top, or degrees), move (${list(MOVES)}), much (1 is usual), lens (24 to 85), lean, shake, blur, over (a name: past their shoulder), glimpse ({"on":"key","at":0.6}: a fast cut to a thing and back). It finds a free view by itself, and leaves room for a jump or somebody who grows.
does: do is ${list(DEEDS.filter((one) => !(one in DEED_KINDS)))}. walk and run need "to": [x,z] or a name. point, reach, look, turn take "to". feel takes "feeling". Doors: try-handle, open ("times":0.15 is a crack; "colour" is what is seen behind it, such as "#05060a" for darkness, so put nothing there yourself), close. Lamps: light, dark, flicker.
What is named is seen while it is named, whole, in a hand or before them: no "one pancake" without a pancake. Build what is not in the list. Cause and effect are one shot: who drops it, the thing, and its THUD.
Find the deed that the words tell: who does what, with which thing, to whom? raise-arms is for one cheer or fright.
With things, and what they change stays so in the next shots of the place. thing is the id of a prop, or a ready prop:
${about(TOLD_DEEDS)}
effects: show is ${list(EFFECTS)}. word (text such as -1 or ???, small, beside "to") and sign (text such as 1 HOUR LATER) are written; the others belong to somebody or a point, "to". Dust, earth, and drops of a deed come by themselves.
says, in a film without narration: [{"who":"ivy","text":"Not the cake.","at":0.6}]. Leave seconds out: the shot gets as long as the voice. unseen: true when they are heard but not there.
sounds: what people and things do in the picture sounds by itself, at the moment of contact, and so does each place. Write only what is not shown, and what needs a word: ${about(MADE).replaceAll("\n", "; ")}; whoosh-soft, whoosh-fast, riser, tick, thud-soft, hit-deep, bell, chime, page-turn, paper; or a file. word is drawn large. hit makes the picture shake and everybody jump, and the music is silent before it: use it for the one or two big moments.
film: title, label (small at the top, such as PART 1), shape (9:16; when asked 16:9, 1:1, 4:5), score. At most ${MAX_SECONDS}s.

DIRECT IT. Before the first shot, one line each:
ABOUT: what is it about, beyond what happens? A shot that does not serve it goes.
WHOSE film is it? The camera stays nearest to them.
KNOW: what do we know before they do? Show it by second 4, or hide it until the turn.
PEAK: the one picture that it is all for. It alone gets the nearest or widest view, the longest hold, the silence.
PLANT: a thing seen early, whole, for a second, that looks harmless and decides the turn.
SIDE: where the hero looks and goes, the same until the turn.
MUTE: is it clear without sound? Words add only what cannot be seen.
Then name the moment of a shot that is one, such as "moment":"wish". It sets the size, height, angle, and move that you leave out. What happens; how long if told slowly; the shot before > the shot after:
${momentsText()}
Half of the shots are still: the camera moves because somebody moves, or understands. Cut on a look or a deed, not at the end of a sentence. close is for the peak and three others. A held shot has one small deed. The last shot has the camera of the first, with one thing different, and shows how it ended, not a face that waits.

SCORE, music that follows the pictures
{"tempo":97,"parts":[{"shot":"start","play":["box","pluck"],"chords":"Dm Bb Gm A","tune":"D5 A5 F5 A5 E5 A5 F5 D5"},{"shot":"crash"},{"shot":"search","play":["strings","heart"],"chords":"Dm Bb","rise":true}]}
A part begins with its shot and goes on until the next. One without chords and tune is silence. chords: one a bar of 4 beats; tune: two notes a beat, - is a rest; both repeat. play: ${list(INSTRUMENTS)}. box (a music box), piano, or marimba (funny) play the tune; pluck, bass, strings, and heart play the chords. loud: 1 is usual. rise grows and breaks off. Write a small tune of your own, and bring it back at the end, changed or unfinished.

WAYS OF TELLING. Choose one first, and read it with scene_kit and "way" before you write a word. It decides how many words and shots there are.
${about(WAYS)}`;
}
