# How to write a shot

A shot is one web page component. Picassio films it picture by picture, so nothing has to run in real
time. You write what is seen at the second `t`. The pages in `examples/ocean` are one whole film.

## In this order

1. **All words first.** 5 to 8 lines, 75 to 85 words for 30 seconds. The first line is the most
   surprising one, in at most 9 words, without a greeting. The last line leads back to the first
   picture. Only facts you are sure of. A shot is as long as its line: the voice decides, not you.
2. **One deed for each line.** Write it down before any code: "the turtle is swept over the edge", not
   "a waterfall". The thing that is told does what is told, at the moment its word is said.
3. **The code**, one shot at a time.
4. **Look** at 8 pictures of each shot, and repair. Nobody gets the first try right.
5. **Film** only when each shot has passed the questions at the end of this page.

This is the plan of the film in `examples/ocean`. Write one like it: a real subject for each sentence,
what it does, and the word on which it does it.

| Said | Subject and deed | On the word |
|---|---|---|
| The tallest waterfall on Earth is under the ocean. | A turtle rides the stream and is swept over the edge; the camera falls with it | "under" |
| It drops three and a half kilometres, in the dark. | The water falls past the tallest one on land while a ruler counts; then the lights go out and a submarine turns its lamp on | "half", "dark" |
| This shrimp snaps its claw, and the bubble gets almost as hot as the sun. | The claw opens, snaps, and shoots a bubble; hard cut into the bubble, which burns | "snaps", "bubble", "hot" |
| The longest mountain range? Also down here. It circles the whole planet. | A flight over peaks in 3D; hard cut to the planet, and a glowing line runs around it | "circles" |
| When this jellyfish gets old or hurt, it turns back into a baby. | It swims, wrinkles, sinks, and in a flash stands there as a polyp | "old", "turns", "baby" |
| And the deep sea floor? We have seen less than one percent of it. | A lamp finds a crab; the camera goes up until that light is a dot on a huge dark map | "seen", "less" |
| So what else is falling in the dark? | The turtle from the start still falls, and a giant eye opens behind it | "falling", after "dark" |

## What a shot knows

```jsx
export default function Shot({ t, duration, at, words, width, height }) {
  const snap = at("snaps"); // the second in which the voice says this word
  return <>
    <Paint code="vec3 paint(vec2 p){ return mix(vec3(0.,.04,.1), vec3(0.,.4,.55), p.y+.5); }" />
    <Camera x={540} y={960} zoom={go(t, 0, snap, 1, 1.3)}>
      <Svg><circle cx={540} cy={960} r={80 + 300 * spring(t, snap)} fill="#ff8a5f" /></Svg>
    </Camera>
  </>;
}
```

The picture is 1080 by 1920, or 1920 by 1080 when it lies. Everything here is there without an import:

| Name | What it does |
|---|---|
| `at("word")` | When a word is said. Hang every deed on it, never on a number of seconds |
| `go(t, start, seconds, from, to, ease)` | From one value to another. Eases: linear, in, out, smooth, snap, over, ready |
| `keys(t, [[0, 1], [snap, 1.2, "smooth"], [duration, 2, "in"]])` | Through several values |
| `spring(t, start, seconds, bounce)` | 0 to 1 and a little past it. For what lands, pops up, or is born |
| `wander(t, seed)`, `chance(seed, more)` | Soft swaying, and chance that is the same each time |
| `<Paint code values />` | Each point by a sum: water, sky, fire, light, ground. `noise(p)`, `clouds(p)`, and `t` are there. Give `values` for what changes |
| `<Svg>` | People, animals, things, numbers |
| `<Canvas draw={(pen, t) => …} />` | Hundreds of strokes or dots: water, sparks, bubbles, tentacles |
| `<Canvas start step draw />` | What has to be simulated. `step(state, seconds)` runs 60 times a second |
| `<Space start={({ scene, camera }) => { …; return (t) => { … } }} />` | 3D with `THREE`: land, a planet, a product in light. `studio={1}` for metal and glass |
| `<Camera x y zoom turn>` | The point x, y comes to the middle |
| `earthMap()`, `onEarth(lon, lat)` | The real land for a ball, and a place on it |
| React and its hooks, `THREE` | As you know them |

Fonts: Montserrat to read, Anton for a large number, Fraunces, Space Grotesk, Caveat.

## What makes it good

- **Three layers in each picture**: a painted ground that moves, the subject, and small things in the
  air or water. A subject on one colour looks like a slide.
- **Begin in the middle.** At second 0 the subject is large and already moving. No title.
- **The subject acts, and the camera has a reason**: it falls with the turtle, jumps at the snap, goes up
  to show how small the light is. A slow zoom alone is not movement.
- **Weight.** Get ready, do it fast, go too far, come back. `ready` or `in` before, `over` or `spring` after.
- **One idea grows in each shot**, or two pictures with a hard cut on a word: mountains, then the planet.
- **Change the world from shot to shot**: colour, size, 2D and 3D. The same hero looks the same when it
  comes back, so copy its component word for word.
- **The subject has the free space.** It stands in the middle between the top and the captions, and
  looks, swims, or shines into the picture, never out of it.
- **Eyes** on what lives. Round, dark, with a white spot, and they look at what happens.
- **One number for a shot**, 125 to 210 pixels, in one colour, and not what the captions say already.
  If it counts up, it arrives before its word is said and then stays: people stop a film to read it.
- **Show where we are in a list.** "5 facts" needs a small 1 to 5, so that people wait for the last one.

## What went wrong, and how to avoid it

- **Captions** stand between 1300 and 1530. Nothing that has to be seen may be there at that moment:
  no ruler, no face, no foot of a waterfall. Leave 100 pixels at each side, and 250 at the top.
- **A deed at the edge.** Work out where it is seen: `540 + (x - cameraX) * zoom`. The claw snapped just
  outside of the picture.
- **An empty half.** The submarine sat at the side and shone out of the picture, and the lower half was
  black. When the light goes out, what is left has to fill the picture.
- **Something cut off that is not meant to be.** A crab and a turtle lost a part at the left edge. Either
  it is whole, or it is so large that it is clearly a close shot.
- **Small print.** A label under 45 pixels cannot be read on a phone.
- **Things that hang in the air.** Water comes from somewhere, a stalk stands on something. Draw where
  it begins and where it ends.
- **A camera in 3D that goes through the land.** Stay higher than the highest top, and look down a
  little. Say how high the land can be, and add 2.
- **A 3D camera that stands too near.** An upright picture is narrow: with `fov` 50 it shows a width of
  only half the distance. For two people beside each other, stand 2 to 3 times their height away.
- **A picture that says it wrong.** The baby of that jellyfish is a stalk on a rock, not a small
  jellyfish. Ask yourself what the thing really looks like.
- **A sentence that is almost true.** "As hot as the sun" is true for its surface only. Say so, in the
  words or beside the number.
- **The second picture too early.** The bubble looked like the sun while "the bubble" was said. Keep the
  first thing until its word is over.
- **A bar or a number that does not fit its drawing.** Use one value for all of them.
- **An animal that turns around** is mirrored, not turned by 180 degrees, or it lies on its back.
- `-(x ** 2)` needs these brackets. `t` in `<Paint>` is there already, so do not give it in `values`.
- Under 1000 strokes, and `sharp={0.55}` for land in 3D, keep a picture under a second.

## Look, and be hard

For each shot, at 8 moments, answer yes or repair it:

1. Cover the words. Would a stranger know the sentence from the picture?
2. Is each thing whole, joined to what holds it, and away from the captions and the edges?
3. Does the deed happen on its word, and does something act in each second?
4. Is it the real thing, and is each number right, also in a picture taken while it counts?
5. Is the subject in the middle of the free space, facing into it, and is no half of the picture empty?
6. Do the last picture of a shot and the first of the next differ at a glance?

## Where the time goes

The film in `examples/ocean`, 888 pictures of 1080 by 1920, took 5.8 minutes in three browsers on a
server with 16 very busy processors and no graphics card. Your code takes 2 to 30 milliseconds for a
picture. Painting it takes 70 to 180 on a calmer server, and several times that on a busy one. So what
counts is how much is painted:

- `<Paint>` over the whole picture with several `clouds`, and `<Canvas>` with a thousand strokes, are the
  dearest. The waterfall, which has both, was the slowest shot in nearly every measurement.
- Leave `sharp` of `<Paint>` at 0.4 for water, sky, and light. Only fire and sharp lines need 0.6.
- Look at a quarter of the size, 8 pictures for each shot, and film the whole once.
- 24 pictures a second instead of 30 save a fifth.
