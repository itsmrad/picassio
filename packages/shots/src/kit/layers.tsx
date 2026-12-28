import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { useShot } from "./shot.tsx";

const FULL = { position: "absolute", inset: 0, width: "100%", height: "100%" } as const;

/** A drawing over the whole picture, in its pixels. */
export function Svg({ children }: { children?: ReactNode }) {
  const { width, height } = useShot();
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: it is only filmed, and nobody hears it.
    <svg viewBox={`0 0 ${width} ${height}`} style={{ ...FULL, overflow: "visible" }}>
      {children}
    </svg>
  );
}

/** What the cameras around something do to it. */
const View = createContext<DOMMatrix | null>(null);

/** Looks at one point of what is inside it. That point comes to the middle of the picture. */
export function Camera(props: {
  x: number;
  y: number;
  zoom?: number;
  turn?: number;
  children?: ReactNode;
}) {
  const { width, height } = useShot();
  const { x, y, zoom = 1, turn = 0, children } = props;
  const own = new DOMMatrix()
    .translate(width / 2, height / 2)
    .rotate(turn)
    .scale(zoom)
    .translate(-x, -y);
  const view = (useContext(View) ?? new DOMMatrix()).multiply(own);
  return (
    <View value={view}>
      <div style={{ ...FULL, transformOrigin: "0 0", transform: own.toString() }}>{children}</div>
    </View>
  );
}

type Pen = CanvasRenderingContext2D;

/** Paints with a pen. What simulates gives `start` and `step`, which is called 60 times a second. */
export function Canvas<S>(props: {
  start?: () => S;
  step?: (state: S, seconds: number, at: number) => void;
  draw: (pen: Pen, t: number, state: S) => void;
}) {
  const { t, width, height, each } = useShot();
  // It always covers the picture, also when a camera looks at something far outside the first view.
  const view = useContext(View) ?? new DOMMatrix();
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef<{ now: S }>(undefined);
  const step = useRef(props.step);
  step.current = props.step;
  state.current ??= { now: props.start?.() as S };
  useEffect(() => each((seconds, at) => step.current?.(state.current!.now, seconds, at)), [each]);
  useLayoutEffect(() => {
    const scale = devicePixelRatio;
    const one = canvas.current!;
    const pen = one.getContext("2d")!;
    if (one.width !== Math.round(width * scale)) {
      one.width = Math.round(width * scale);
      one.height = Math.round(height * scale);
    }
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, one.width, one.height);
    pen.save();
    pen.setTransform(new DOMMatrix().scale(scale).multiply(view));
    props.draw(pen, t, state.current!.now);
    pen.restore();
  });
  const transform = view.inverse().toString();
  return <canvas ref={canvas} style={{ ...FULL, transformOrigin: "0 0", transform }} />;
}

export interface Room {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
}

/** A room in 3D. `start` builds it once and answers with what moves it at each moment. */
export function Space(props: {
  start: (room: Room) => (t: number) => void;
  /** Soft light from a studio, which makes metal and glass look real. */
  studio?: number;
  /** Of the size of the picture. Less is faster. */
  sharp?: number;
}) {
  const { t, width, height } = useShot();
  const canvas = useRef<HTMLCanvasElement>(null);
  const made = useRef<{ room: Room; move: (t: number) => void }>(undefined);
  useLayoutEffect(() => {
    if (!made.current) {
      const renderer = new THREE.WebGLRenderer({
        ...{ canvas: canvas.current!, antialias: true, alpha: true },
        preserveDrawingBuffer: true,
      });
      renderer.setPixelRatio(devicePixelRatio * (props.sharp ?? 0.7));
      renderer.setSize(width, height, false);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.shadowMap.enabled = true;
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 500);
      if (props.studio) {
        const light = new THREE.PMREMGenerator(renderer);
        scene.environment = light.fromScene(new RoomEnvironment(), 0.04).texture;
        scene.environmentIntensity = props.studio;
      }
      const room = { THREE, scene, camera, renderer };
      made.current = { room, move: props.start(room) };
    }
    const { room, move } = made.current;
    move(t);
    room.renderer.render(room.scene, room.camera);
  });
  return <canvas ref={canvas} style={FULL} />;
}

const SHADER = `precision highp float;
uniform vec2 size; uniform float t;
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float clouds(vec2 p){ float v=0.,a=.5; for(int i=0;i<5;i++){ v+=a*noise(p); p=p*2.03+17.1; a*=.5; } return v; }
`;

/**
 * Paints each point with a sum: `vec3 paint(vec2 p)`, where p is 0 in the middle and goes up to 0.5 at
 * the top. It can use t, noise(p), clouds(p), and the numbers in `values`.
 */
export const Paint = (props: Painting) => <PaintOne key={props.code} {...props} />;

interface Painting {
  code: string;
  values?: Record<string, number>;
  sharp?: number;
}
function PaintOne(props: Painting) {
  const { t, width, height } = useShot();
  const canvas = useRef<HTMLCanvasElement>(null);
  const made = useRef<{ gl: WebGLRenderingContext; program: WebGLProgram }>(undefined);
  useLayoutEffect(() => {
    const one = canvas.current!;
    if (!made.current) {
      const scale = devicePixelRatio * (props.sharp ?? 0.4);
      one.width = Math.round(width * scale);
      one.height = Math.round(height * scale);
      const gl = one.getContext("webgl", { preserveDrawingBuffer: true })!;
      const program = gl.createProgram();
      const names = Object.keys(props.values ?? {});
      const texts = [
        "attribute vec2 a; void main(){ gl_Position=vec4(a,0,1); }",
        `${SHADER}${names.map((name) => `uniform float ${name};`).join("")}
${props.code}
void main(){ gl_FragColor=vec4(paint((gl_FragCoord.xy-size*.5)/size.y),1); }`,
      ];
      for (const [i, text] of texts.entries()) {
        const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!;
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw new Error(`Paint: ${gl.getShaderInfoLog(shader)}`);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(gl.getAttribLocation(program, "a"), 2, gl.FLOAT, false, 0, 0);
      made.current = { gl, program };
    }
    const { gl, program } = made.current;
    gl.viewport(0, 0, one.width, one.height);
    gl.uniform2f(gl.getUniformLocation(program, "size"), one.width, one.height);
    gl.uniform1f(gl.getUniformLocation(program, "t"), t);
    for (const [name, value] of Object.entries(props.values ?? {}))
      gl.uniform1f(gl.getUniformLocation(program, name), value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  });
  return <canvas ref={canvas} style={FULL} />;
}
