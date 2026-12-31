# Drawing whatever lives

There is no ready figure. Each one is made for this film, in the taste of the person who asked. That taste picks the way:

- **Flat, like a picture book or a poster: SVG.** Films ten times faster than 3D, and is best for a face that talks to us (from the front, large), a walk from the side, many people. Limbs with `film.elbow` and `film.outline`, feet from `film.step`, one side of the light, creases, a shadow on the ground.
- **Round, like a made figure or lifelike**, or seen while it turns, dances, flies, holds something: `body` in `film.space`, one skin that grows around bones.
- Octopus, snake, worm, plant, jelly: `limb` and `soft`, see `3d`.
**In a film of many shots**, make each figure once in `shared`, with the pose as what you give it, and spend on it first: `film.hero = (space) => { …; return { it, pose(p) } }`.

**First on paper**, in your mind: what does everybody know it by? Where are the joints, which way does each bend? What carries the weight? What is it doing, and what does it feel? Real proportions, then push one thing (large ears, long arms).

## `body`: say where the joints are and how thick the flesh is
```js
film.space("#room", ({ THREE, scene, camera, body, eye, mouth }) => { // …ground, sky, a warm light, a cold one from behind, a HemisphereLight…
  const it = body({ sun: [-3, 5, 3], // where the main light stands: the shadow on the floor falls away from it
    bones: { hips: [null, 0, 1, 0], chest: ["hips", 0, 1.35, 0], armL: ["chest", 0.2, 1.45, 0], foreL: ["armL", 0.4, 1.25, -0.02], handL: ["foreL", 0.59, 1.07, 0] },
    parts: {
      skin: { colour: "#a86f4c", kind: "skin", shapes: [{ on: "foreL", to: "handL", r: [0.045, 0.03] }] },
      shirt: { colour: "#e8dcc4", kind: "cloth", shapes: [{ on: "hips", to: "chest", r: [0.15, 0.17], flat: [1.1, 1, 0.75] }, { on: "armL", to: "foreL", r: [0.075, 0.06], melt: 0.06 }] } } });
  return (t) => {
    it.bones.chest.rotation.x = 0.03 * Math.sin(t * 2); // turns first, then what reaches
    it.reach("handL", [0.4, 1.3 + 0.2 * Math.sin(t * 3), 0.35], { bend: [0.3, 0, -1] }); }; });
```

- **bones**: `name: [parent, x, y, z]`, the joint of the body at rest, looking along +z, floor at y 0. A name that ends in `L` (`footL`,
  `toeL2`) is made on the right too, with `R`. **At rest the arms are half raised sideways and the legs a little apart**, straight but for a hint of the bend: what lies close at rest grows together, and then stretches like a bat's wing.
- **shapes**: `{ on: bone, from, to, r: [at from, at to], melt, flat: [x, y, z], cut, both }`. A round cone that bends with its bone and melts into the others.
  `from` and `to` are places at rest or names of bones; without them it is a ball on the joint. `cut: true` takes away: an eye socket, a mouth. `both` mirrors one in the
  head. **12 to 40 shapes make a body**: a calf is thick above and thin below, a rump and a chest are two shapes, a knee is a hint, never thicker than the leg above it.
- **parts** grow apart from each other, so a sleeve really ends. Make the shirt 0.01 to 0.02 wider than the arm in it, and draw no skin that cloth hides. `kind`: skin, hide,
  cloth, hair, fur, scales, smooth. `fur: 0.05` grows hair that long, or `fur: ([x, y, z]) => …`; `lie: ([x, y, z]) => [0, -1, -0.4]` is the way it lies. Finer net: `detail: 0.015` (0.035).
  Marks: `paint: "vec3 paint(vec3 p, vec3 n, vec3 c){ … return c; }"` in glsl, p at rest: stripes, a pale belly, red cheeks, a seam. `noise` and `clouds` are there.
- **`reach("handL", place, { bend, level })`** lays the two bones above it so that it gets there. `bend` is where the elbow or knee points: person's knee
  `[0, 0, 1]`, elbow `[0.3, 0, -1]`. `level: true` keeps a foot flat. **Never guess the angles of an arm or a leg**: say where hand and foot are.
- **`on("head", thing, it.front(0.04, 1.7), size)`** puts an eye, a nose ring, glasses, a pen on a bone; `front(x, y)` finds the skin there. `at("handR", [x, y, z])` tells where a place is now.
- **`web([["wristL", "tipaL"], ["wristL", "tipbL"], ["wristL", "elbowL", "wingL", "hips"]], { colour, sag })`**: skin stretched between rows of bones: wings, fins, a skirt, a cape. The other side comes by itself.
- `film.step(gone, stride, offset, planted)` gives `along`, `up`, `roll` of a foot when the body has gone so far, and it never slips. Person: offsets 0 and 0.5, stride 1.4 for a leg of 0.9, `planted` 0.62; old 0.75
  and half the stride; run 0.35. Four legs walk: 0, 0.25, 0.5, 0.75 (left behind, left front, right behind, right front).

## Numbers
- **Grown person**: 7.5 heads high, a drawn one 5 to 6; child of 5: 5 heads, a drawn one 3.5 to 4, a large skull, short legs, round belly. Eyes lie in the *middle* of the head, one eye apart. Elbow at the waist,
  hand at the middle of the thigh. Shoulders 2 heads wide. Old: head forward, back round, knees never straight, feet hardly lifted.
- **Hand** as long as the face. Palm half of it, middle finger the other half; four fingers of three bones (0.5, 0.3, 0.2), fanned out a little, each of another length;
  the thumb begins near the wrist, points sideways, and bends across. A loop over the fingers writes them. A hand that holds something: all fingers bend, the thumb comes from the other side, and the thing lies between them.
- **Animals**: the knee of a dog, horse, or bird sits at the belly and points forward; what bends backwards halfway is the heel. An elephant stands on columns. The head hangs on the neck, not on the front of the body.

## A face
**It carries the feeling, so it is large and easy to read.** Whoever is seen whole and small gets a larger head, larger eyes, a wider mouth. These numbers are for a head of radius 1 with its middle at 0: multiply them by the radius of yours, `detail: 0.05` too. Push them for this one person; nobody has them all.
- Skull, two cheeks (0.4, low and wide), chin (0.26, on a bone `jaw`), nose, ears are shapes. Ears lie between eye and nose. A red breath on cheeks and nose tip with `paint`.
- Sockets: `cut` balls of 0.25 at x 0.37. In them `eye` of size 0.25 (drawn) or 0.15 (lifelike), so deep that a third stands out; `iris` 0.6 leaves white around it.
  Turn both to one place. `lid.value`: wide awake 0, calm 0.25, laughing 0.15 to 0.4, shut 1.
- `const lips = it.on("jaw", mouth({ lip }), it.front(0, -0.44), 0.62)`, then `lips.set(open, wide, smile)` and `jaw.rotation.x = open * 0.12`.
- Brows are a part of their own on bones `browL`, two cones thick in the middle, clearly above the eye. `position.y += up`; `rotation.z = turn` on the left, `-turn` on the right:
  joy: up 0.06, turn -0.1, lid 0.15, lips 0.75, 0.2, 1 · surprise: 0.14, -0.05, lid 0, lips 0.7, -0.3, 0 · worry, sorrow: 0.12, -0.35, lid 0.12,
  lips 0.1, 0, -0.9 · anger, effort: -0.1, 0.4, lid 0.3, lips 0.25, 0.3, -0.6. Go from one to the next in 0.2 s, and hold it.
- **Hair is locks, not a helmet**: a cap with the face `cut` out, and in a loop 20 to 40 cones from the crown to the rim, `r: [0.17, 0.03]`, each of another length and turn, on two bones that move late. Long hair: `limb`s, or rows of cones on a chain of bones. Never one smooth ball.
- SVG: shaded with gradients from one side, the shade of the nose and under the chin, wet eyes with lids, hair in locks with a few loose ones, nothing the same left and right. Brows whose inner ends are lower than the outer ones are angry, always.
- **It talks**: `const { open, wide } = film.talk(t)` follows the words that are said. Brows go up on the important word, the head nods with it, a blink comes every 2 to 4 seconds and when the look jumps.
- **Limbs in SVG are flesh, whole from the shoulder to the hand**: `const e = film.elbow(shoulder, hand, upper, lower, to)`, where `to` is the place the elbow points at (a person's: down and outwards; a knee: forward),
  then `film.outline([[...shoulder, 48], [...e, 33], [...hand, 20]], more)` is the `d` of a path as thick as each place says. First all with `more` 5 in the dark line, then in skin or cloth, then a patch without line over the shoulder: the arm grows out of the body.
  Who talks to us has the elbow low at the side, often below the picture. One hand comes up on one word and rests again. No forearm without its upper arm, no two open palms.

## Weight and life
1. **The hips lead.** In a step the body sinks when a foot lands and rises over the straight leg; hips and shoulders turn against each other; the head stays calm. Standing, the weight is on one leg.
2. Before a jump, a throw, a blow: sink and go back. After it: too far, then settle. What is heavy starts late and stops late.
3. Everything loose is late: ears, tail, hair, skirt, belly at `t - 0.1` to `t - 0.3`. Chest and belly breathe always.
4. Nothing runs in one rhythm. A dance has a beat (bounce on it), but each arm has its own way, and one pose is held.
5. The look goes first, then the head, then the body. Something always has a target: the ball, the water, us.
6. **Stop at the pose that tells it**: seen as a black shape, one must know what it does. One curve runs from head to foot; who swims or flies lies along it, nearly flat. Three quarters from the side says more than straight from the front.
Look at each picture and ask: does it stand on the ground, or hang? Is a joint bent the wrong way, a limb too short, a hand a mitten? Do both eyes look at one thing? Does hair look like a helmet? Would I know its mood without the face, and from the face alone?
