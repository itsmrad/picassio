# Things and places from nothing

A jar, a phone, a car, a temple, a street, a forest, the inside of a cell. Page `3d` has the stage and its names.

**First answer these, in one line each, for this request and this person:**

1. *How large is it really?* Say what one unit is: 1 = 10 cm for a jar, 1 m for a kitchen, 10 m for a street.
   Work out every other size from that: a door is 2 m, a table 75 cm, a cup 9 cm, a car 4.3 m, a storey 3 m.
2. *Where does the light come from, and what hour is it?* One lamp, window, or sun, from the side or half behind.
3. *Where does the eye stand?* Where a person would hold a camera, not in the middle and not straight on.
4. *What happens to it?* The lid turns, the pot boils over, the rain hits the leaf. Drifting closer is no deed.
5. *Which look?* Choose it for the request: a photograph, a painting, a model of paper, a dark and wet street. The same
   words from two people may get two looks. The rules below hold for all of them.

## Light: one call for the whole place

```js
light({ sky: "#7d9cc9", horizon: "#f3cfa4", ground: "#4a3a2e", sun: "#ffcf95", from: [-5, 3, 1.5], strong: 4, around: 5 });
```

It gives the sky, the light that comes back from sky and ground, reflections in all that is smooth, a sun with real
shadows, and the soft dark where things meet. `around` is how far from the middle shadows are needed: just larger than
what is seen near, or they get coarse. No hemisphere light and no painted shadow spots beside it.

- **The shadow side stays dark.** `fill` 0.3 at night and in a room, 0.6 by day. If you can see everything equally well,
  the light is flat: less `fill`, more `strong`, `from` further to the side. Low sun (`from` y 2 to 3) shows all shapes.
- **Night and rooms**: dark `sky` and `horizon`, `strong` 1 to 2 in blue for the window or moon, and then the warm lamps
  that are seen: `PointLight` at each lamp, at most three. Pictures of windows and lamps are `MeshBasicMaterial`.
- In a room, a wall with a hole for the window, between sun and table, throws bars of light.
- `const lamp = light(…)`: change `lamp.intensity` and `scene.environmentIntensity` when a light goes on or out.

## What it is made of

`surface({ color, roughness, metalness, size, stains, grain, bumps, stretch })` is a material with stains and grain in its
colour and shine. Use it for nearly all: one even colour is what looks like plastic. `size` is how large the pattern is:
half as large as the thing. On houses and roofs stains 0.15, or a far street looks dirty.

| Of | Settings |
|---|---|
| Wood | roughness 0.55, `stretch: [1, 0.1, 1]` across the boards, stains 0.5; each board a little other in colour |
| Stone, plaster, brick | roughness 0.9, stains 0.4, bumps 0.03. Stones and bricks differ in colour, size, and depth |
| Enamel, glaze, car paint | roughness 0.25, `clearcoat: 1`, stains 0.05, bumps 0 |
| Steel, brass, chrome | metalness 1, roughness 0.15 to 0.4, colour "#d8d8d8" or "#d9a441", stains 0.3, bumps 0 |
| Glass | `transparent: true, opacity: 0.18, roughness: 0.05`, colour nearly white, with a thick rim and bottom that are less clear. What is inside fills it: first a closed body of oil, juice, or syrup, a little smaller than the glass, then pieces that touch the glass from inside. Loose pieces in empty glass look broken |
| Water, wet ground | roughness 0.05 to 0.15, dark colour; puddles only at night or in rain, where lamps shine in them, with rings where drops fall. By day they are pale sheets of paper: the ground is dry |
| Leaves, cloth, wax | `side: THREE.DoubleSide`, roughness 0.7, and a little `emissive` of its own colour where light shines through |

- Edges are never sharp: `box(wide, high, deep, round)` has round ones that catch the light. Turned things: `LatheGeometry`
  with an inside, a lip, and a foot. A shape cut out: `ExtrudeGeometry` with a bevel.
- **Used, not new**: a scratch, a drip on the rim, a crooked label. Repeated things differ in turn, size, and colour,
  one lies askew, one is missing. Rows of the same thing look like a toy.
- **Words on a thing**: `map: print(1024, 512, (pen) => …)` paints on a label or sign, and `(pen, t) => …` on a screen.
  Large letters, one name, spelled as the user wrote it. Turn the thing so that it can be read.

## The picture

- **Near, middle, far.** Something dark or soft close to the lens at one edge, the subject behind it, and a world behind
  that which is paler. Upright, the third above the subject needs a reason: a window, branches, steam, sky with weather.
- **A small thing is small because the lens says so.** `lens.focus = camera.position.distanceTo(subject)` and `lens.blur`
  0.3 to 0.6, each picture anew: the wall behind gets soft. Moving `focus` from one thing to another is a deed.
- **A large place is large because the air says so.** `lens.blur = 0`, or it looks like a model. Fog in the colour of the
  horizon, three depths of houses or trees, the eye 1.6 m above the ground or looking up, and something of known size:
  a person, a bird, a lit window, a bicycle.
- **Streets and cities**: the subject keeps its full colour, and only what is far gets pale: in clear weather
  `scene.fog.near` is three times as far as the subject, and `scene.fog.far` ten times. Houses on both sides, one near
  enough to be cut by the edge. From above, look along the streets until the horizon and its sky are seen, never down.
- **The ground in front is a third of an upright picture.** Lay something across it: the long shadow of a house or a
  tree that is outside, a kerb, leaves, a dog that sleeps. Or go so low and near that the subject covers it.
- Turn boxes and houses 20 to 40 degrees, so that a light and a dark side are seen. No wall flat behind the subject.
- The air is not empty: steam, dust, drizzle, sparks. Thin, lit from behind. And everything answers: the flame
  flickers on the pot, the rain bends the leaf, the taxi throws up the puddle.
- **Tiny worlds** (a cell, a vein, a chip): no sky and no floor. Things press at each other from all sides, half clear,
  with light through them, blur 0.5, and always drifting. Three sizes of things at least.

## Light work

A person waits for each picture, so spend where the eye is. Measured on a pot that boils in a kitchen: materials a
quarter, steam a fifth, shadows a seventh, two more lamps a fifteenth. So:

- `clearcoat` on the one or two things the shot is about. Tiles, floors, and walls shine with a low `roughness` alone.
- Steam and other large see-through things: three to five `puff`, not nine, and none that covers half the picture.
- Triangles 200,000 for all, for each is drawn again for its shadow. Repeat with `InstancedMesh`; a far ball has 8 by 6 parts.
  What is small or far throws no shadow: `mesh.userData.shadow = false`.
- `sharp: 0.5` for fog, rain, night, and all that is soft. Never draw a scene twice for its reflection.
- Do not write shaders for wood, stone, or wet: `surface` has them, and a mistake in a shader leaves a hole.

**Look again for** things that float or sink in, a cup as large as the pan, shadows that fall two ways, an empty half, a
straight-on view. Does it look like a toy? Then less `fill`, more stains, rounder edges, and the camera nearer and lower.
