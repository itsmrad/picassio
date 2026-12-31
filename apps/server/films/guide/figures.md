# Ready figures

In `film.space`, `figure("name", options)` puts a finished figure into the scene. Use it before you draw one
yourself: it is well made, moves by itself, and is the same in every shot.

```js
film.space("#body", ({ THREE, scene, camera, figure }) => {
  const octo = figure("octopus", { jets: [film.at("away")] });
  octo.group.position.set(0, -0.4, 0);
  return (t) => octo.pose(t);
}, { sea: true });
```

- Write the name as it is, in quotes. A page loads only the figures that it names.
- `group` is placed, turned, and made larger as any object of three.js. Call `pose(t, state)` for every picture.
- About 2 units high, stands on y 0, looks along +z, unless the table says something else.
- Two or three figures in one shot are enough: each one costs time to film.

| Name | Options | Deeds |
|---|---|---|
| `octopus` | `jets`: the seconds in which it shoots forward | Swims, blinks. `heartsAt(t, [seconds], stop)` shows its three hearts. More in page `3d` |
