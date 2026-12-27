# Titles and captions with the API

Your own program can write titles and captions, and set their look. In the app, see
[captions and text](captions-and-text.md).

## Try it

First set `PICASSIO` and `PICASSIO_KEY` as in [the API guide](api.md). Save this as `captions.sh`
and run `bash captions.sh`. It makes a new project.

```sh
API=$PICASSIO/api/v1
AUTH="Authorization: Bearer $PICASSIO_KEY"
edit() { curl -s $API/projects/$PROJECT/commits -H "$AUTH" -H 'Content-Type: application/json' -d "$1"; }
PROJECT=$(curl -s $API/projects -H "$AUTH" -H 'Content-Type: application/json' -d '{"name":"Titles"}' | jq -r .id)

edit '{"label":"Add title","ops":[{"type":"clip.add","trackId":"trk_overlay","clip":
  {"type":"text","id":"title_1","text":"Goa, May","startMs":0,"durationMs":3000,
   "animateIn":"rise","style":{"size":0.09,"color":"#ffd84d"}}}]}' | jq '{revision}'

edit '{"label":"Captions","ops":[{"type":"captions.set","trackId":"trk_captions","clips":[
  {"type":"caption","id":"cue_1","startMs":0,"durationMs":1600,"words":[
    {"text":"We","startMs":0,"endMs":300},{"text":"made","startMs":300,"endMs":700},
    {"text":"it!","startMs":700,"endMs":1600}]}]}]}' | jq '{revision}'

edit '{"label":"Caption look","ops":[{"type":"track.update","trackId":"trk_captions",
  "patch":{"captionStyle":{"highlight":"box","y":0.75}}}]}' | jq '{revision}'

edit '{"label":"Fix a word","ops":[{"type":"clip.update","clipId":"title_1","patch":{"text":"Goa, June","style":{"uppercase":true}}}]}' \
  | jq '{revision}'

curl -s $API/projects/$PROJECT -H "$AUTH" > project.json
jq '.doc.tracks[] | select(.id=="trk_captions") | .captionStyle | {highlight, y, highlightColor}' project.json
jq '.doc.tracks[] | select(.id=="trk_overlay") | .clips[0] | {text, size: .style.size, uppercase: .style.uppercase}' project.json
```

```
{
  "revision": 1
}
{
  "revision": 2
}
{
  "revision": 3
}
{
  "revision": 4
}
{
  "highlight": "box",
  "y": 0.75,
  "highlightColor": "#ffd84d"
}
{
  "text": "Goa, June",
  "size": 0.09,
  "uppercase": true
}
```

## What you can set

- Times are in milliseconds. Word times count from the start of their caption.
- `size` is a part of the video height: `0.09` is 9%. `y` is where captions sit, from `0` (top) to
  `1` (bottom).
- Colours are `#rrggbb` or `#rrggbbaa`.
- Caption `highlight` (how the spoken word stands out): `none`, `color`, `box`, `pop`, `karaoke`,
  `reveal`. `wordsPerCue` goes from 1 to 12.
- Title `animateIn` and `animateOut`: `none`, `fade`, `rise`, `pop`, `slide`, `typewriter`, `words`.
- More style fields: `font`, `weight`, `italic`, `align`, `lineHeight`, `letterSpacing`,
  `maxWidth`, `background`, `stroke`, `shadow`.
- Fonts that come with Picassio include Inter, Anton, Bangers, Bebas Neue, Caveat, Fraunces,
  Montserrat, Oswald, and Space Grotesk. Many Indian scripts, Arabic, Hebrew, and Thai work too.

`captions.set` replaces **all** captions on the track. The reference at `/docs/api` on your server
lists every field.
