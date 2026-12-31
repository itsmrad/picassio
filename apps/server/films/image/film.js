// What every shot has ready, as `film`. The picture at a second depends on that second alone, because
// pictures are made out of order and by several browsers.
(() => {
  const { words = [], seconds, width, height } = window.__shot;
  const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
  const mix = (from, to, part) => from + (to - from) * part;
  const EASES = {
    linear: (p) => p,
    in: (p) => p ** 3,
    out: (p) => 1 - (1 - p) ** 3,
    smooth: (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2),
    snap: (p) => (p >= 1 ? 1 : 1 - 2 ** (-10 * p)),
    over: (p) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2,
    ready: (p) => 2.7 * p ** 3 - 1.7 * p ** 2,
  };
  const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  const draws = [];
  const drawAll = (t) => {
    for (const draw of draws) draw(t);
  };
  const canvases = [];
  window.addEventListener("hf-seek", (event) => {
    const start = performance.now();
    drawAll(event.detail.time);
    if (!window.__isLook) return;
    // Reading one point waits until the picture is really drawn.
    for (const canvas of canvases) {
      const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
      gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
    console.error(`film.js: drawn in ${Math.round(performance.now() - start)} ms`);
  });

  function go(t, start, seconds, from, to, ease = "smooth") {
    if (!EASES[ease]) throw new Error(`There is no ease "${ease}". Use ${Object.keys(EASES)}.`);
    return mix(from, to, EASES[ease](clamp((t - start) / seconds)));
  }
  function chance(seed, more = 0) {
    const x = Math.sin(seed * 127.1 + more * 311.7) * 43758.5453;
    return x - Math.floor(x);
  }
  /** A canvas over the whole of what it is in, at a part of the full size. */
  function canvasIn(place, sharp) {
    const canvas = document.createElement("canvas");
    // To look at a shot, a quarter of the points is enough.
    const scale = window.__isLook ? sharp / 2 : sharp;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    // A ground that reaches the edges is no mistake.
    canvas.setAttribute("data-layout-allow-overflow", "");
    canvas.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px`;
    const parent = typeof place === "string" ? document.querySelector(place) : place;
    if (!parent) throw new Error(`There is no ${place} to paint in.`);
    parent.prepend(canvas);
    canvases.push(canvas);
    return canvas;
  }

  const NOISE = `
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float clouds(vec2 p){ float v=0.,a=.5; for(int i=0;i<5;i++){ v+=a*noise(p); p=p*2.03+17.1; a*=.5; } return v; }
// How thick a puff of ink, smoke, or dust is, which is born at age 0 and spreads until p is 1 long.
float puff(vec2 p, float age){ if(age<=0.) return 0.; p/=.25+.75*(1.-exp(-age*1.8));
  vec2 w=vec2(clouds(p*1.5+age*.12), clouds(p*1.5+9.-age*.1))-.5;
  vec2 v=vec2(clouds(p*2.6+w*3.+4.), clouds(p*2.6-w*3.+21.-age*.15))-.5;
  return smoothstep(0.,.7,1.-length(p+w*1.3+v*.5))*smoothstep(.3,.72,clouds(p*2.2+v*3.4))*exp(-age*.22); }
`;

  /** Shows where the captions will stand, only when somebody looks at the shot. */
  function captions(pen, t) {
    const now = words.findLastIndex(({ from }) => from <= t);
    if (now < 0) return;
    const first = now - (now % 4);
    pen.font = "800 65px Inter, sans-serif";
    pen.textAlign = "center";
    pen.lineJoin = "round";
    pen.lineWidth = 12;
    const lines = [words.slice(first, first + 2), words.slice(first + 2, first + 4)];
    for (const [i, line] of lines.entries()) {
      const at = [width / 2, (height > width ? 1138 : 850) + i * 78];
      const text = line.map((word) => word.text).join(" ");
      pen.strokeText(text, ...at);
      pen.fillStyle = "#fff";
      pen.fillText(text, ...at);
    }
  }
  if (window.__isLook)
    window.addEventListener("DOMContentLoaded", () => {
      window.film.canvas(document.body, captions);
      Object.assign(document.body.firstChild.style, { zIndex: 9999, pointerEvents: "none" });
    });

  window.film = {
    seconds,
    width,
    height,
    words,
    /** The second in which a word is said. `nth` for a word that is said more than once. */
    at(word, nth = 1) {
      const wanted = word.split(/\s+/).map(plain).filter(Boolean);
      const said = words.map(({ text }) => plain(text));
      const starts = said.flatMap((_, i) =>
        wanted.every((one, n) => said[i + n] === one) ? [words[i].from] : [],
      );
      if (starts[nth - 1] === undefined)
        throw new Error(
          `"${word}" is not said here. The words are: ${words.map((w) => w.text).join(" ")}`,
        );
      return starts[nth - 1];
    },
    /** Calls `draw(t)` for each picture. */
    draw(draw) {
      draws.push(draw);
      draw(0);
    },
    /** A timeline of anime.js that the film moves. */
    timeline(defaults = {}) {
      const timeline = anime.createTimeline({ autoplay: false, defaults });
      window.__hfAnime = [...(window.__hfAnime ?? []), timeline];
      return timeline;
    },
    canvasIn,
    clamp,
    mix,
    go,
    /** Through several values: [second, value, how it gets there]. */
    keys(t, frames) {
      const next = frames.findIndex(([at]) => at > t);
      if (next === 0) return frames[0][1];
      if (next < 0) return frames.at(-1)[1];
      const [from, a] = frames[next - 1];
      const [to, b, ease] = frames[next];
      return go(t, from, to - from, a, b, ease);
    },
    /** 0 before `start`, then up to 1 like something on a spring. */
    spring(t, start = 0, seconds = 0.5, bounce = 0.4) {
      const x = Math.max(0, t - start) / seconds;
      return 1 - Math.exp(-6 * (1 - bounce * 0.6) * x) * Math.cos(9 * bounce * x);
    },
    /** Always the same number from 0 to 1 for the same seed. */
    chance,
    /** Wanders softly between -1 and 1 and never repeats. */
    wander(t, seed = 0) {
      const at = Math.floor(t);
      const p = t - at;
      const value = (n) => chance(n, seed) * 2 - 1;
      return mix(value(at), value(at + 1), p * p * (3 - 2 * p));
    },
    /** Paints with a pen: `draw(pen, t)`, in the pixels of the film. */
    canvas(place, draw) {
      const pen = canvasIn(place, 1).getContext("2d");
      this.draw((t) => {
        pen.reset();
        pen.scale(pen.canvas.width / width, pen.canvas.height / height);
        draw(pen, t);
      });
    },
    /** For the shaders of a scene in 3D: noise, clouds, puff. */
    noise: NOISE,
    /**
     * Paints each point with a sum: `vec3 paint(vec2 p)`, or `vec4` with how solid it is, where p is 0 in
     * the middle and y goes up to 0.5 at the top. It can use t, noise(p), clouds(p), puff(p, age), and the
     * numbers that `values(t)` gives.
     */
    paint(place, code, values, sharp = 0.4) {
      // Often written as null when nothing changes.
      values ??= () => ({});
      const canvas = canvasIn(place, sharp);
      const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true });
      const program = gl.createProgram();
      const names = Object.keys(values(0));
      const at = "paint((gl_FragCoord.xy-size*.5)/size.y)";
      const end = /\bvec4\s+paint\b/.test(code)
        ? `${at}; gl_FragColor.rgb*=gl_FragColor.a`
        : `vec4(${at},1)`;
      const texts = [
        "attribute vec2 a; void main(){ gl_Position=vec4(a,0,1); }",
        `precision highp float; uniform vec2 size; uniform float t;${NOISE}${names.map((name) => `uniform float ${name};`).join("")}
${code}
void main(){ gl_FragColor=${end}; }`,
      ];
      for (const [i, text] of texts.entries()) {
        const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw new Error(`film.paint: ${gl.getShaderInfoLog(shader)}`);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(gl.getAttribLocation(program, "a"), 2, gl.FLOAT, false, 0, 0);
      const set = (name, ...value) =>
        gl[`uniform${value.length}f`](gl.getUniformLocation(program, name), ...value);
      this.draw((t) => {
        set("size", canvas.width, canvas.height);
        set("t", t);
        for (const [name, value] of Object.entries(values(t))) set(name, value);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      });
    },
  };
})();
