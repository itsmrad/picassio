import { expect, test } from "vitest";
import { tamed } from "../src/films/guard.ts";
import { changedPage, partsOf } from "../src/films/parts.ts";

const PAGE = `<style>.price{color:#ffe9c9;text-shadow:0 0 50px rgba(255, 140,50,.5);background:url(#abc)} #fade{opacity:0}</style>
<div id="fade"></div><div class="price">₹499 &amp; more</div><!-- <b>no</b> --><p>Room #404</p>
<svg><rect fill="#F00" href="#bed"/><text>0 &lt; 1</text></svg>
<script>
const warm = new THREE.Color('#ffc08a'), cold = 0x6f92e0, a = "rgba(255,140,50,\${t * 0.4})", grey = '#ffc08a80';
film.paint('#fade', \`vec3 paint(vec2 p){ vec3 n=normalize(vec3(.2,.3,.4)); vec3 up=vec3(0.,1.,0.); return mix(vec3(.2,.4,.6), vec3(1.,1.,1.), p.x); }\`);
</script>`;

test("the words and colours of a page are found, and nothing that only looks like one", () => {
  const { words, colours } = partsOf(PAGE);
  expect(words.map(({ text }) => text)).toEqual(["₹499 & more", "Room #404", "0 < 1"]);
  expect(colours[0]).toEqual({ value: "#ffe9c9", isOfWords: true });
  expect(colours.map(({ value }) => value).sort()).toEqual([
    ...["#336699", "#6f92e0", "#ff0000", "#ff8c32", "#ffc08a", "#ffe9c9"],
  ]);
});

test("a change touches only what was changed, in the way it was written", () => {
  const next = changedPage(PAGE, {
    words: [{ at: 0, text: "₹299" }],
    colours: [
      { from: "#ff8c32", to: "#00ff80" },
      { from: "#ffc08a", to: "#102030" },
      { from: "#6f92e0", to: "#0a0b0c" },
      { from: "#336699", to: "#ff0000" },
    ],
  });
  expect(next).toBe(
    PAGE.replace("₹499 &amp; more", "₹299")
      .replace("rgba(255, 140,50,.5)", "rgba(0,255,128,.5)")
      .replace("rgba(255,140,50,$", "rgba(0,255,128,$")
      .replace("'#ffc08a'", "'#102030'")
      .replace("#ffc08a80", "#10203080")
      .replace("0x6f92e0", "0x0a0b0c")
      .replace("mix(vec3(.2,.4,.6)", "mix(vec3(1.000,0.000,0.000)"),
  );
  expect(changedPage(PAGE, { words: [], colours: [] })).toBe(PAGE);
});

test("words that a person types stay words", () => {
  const text = `<script>alert("1")</script> & <b>`;
  const next = changedPage(PAGE, { words: [{ at: 1, text }], colours: [] });
  expect(next).toContain(`<p>&lt;script&gt;alert("1")&lt;/script&gt; &amp; &lt;b&gt;</p>`);
  expect(partsOf(next).words[1]!.text).toBe(text);
});

test("a sealed page begins without frames, links, and rules to load early", () => {
  expect(tamed(`<IFRAME srcdoc="x"></iframe><b>Links</b><link rel="preconnect">`)).toBe(
    `<x-IFRAME srcdoc="x"></iframe><b>Links</b><x-link rel="preconnect">`,
  );
  const kept = `<script type="x-shader/x-vertex" id="sea">a < b</script><script>c</script>`;
  expect(tamed(kept)).toBe(kept);
  expect(tamed(`<script type="speculationrules">{}</script>`)).toBe("<script>{}</script>");
  expect(tamed(`<script type="&#115;peculationrules">{}</script>`)).toBe("<script>{}</script>");
});
