// Runs inside the container, as `node -e` with this text: makes the sounds that a model wrote as code. They
// are in /in/sounds.json, and the answer is one JSON list with a WAV file in base64, or an error, for each.
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

// Code that never ends must not keep the container.
setTimeout(() => process.exit(124), Number(process.argv.at(-1)) * 1000);
const sounds = JSON.parse(await readFile("/in/sounds.json", "utf8"));
const browser = await chromium.launch({
  executablePath: "/usr/local/bin/headless-shell",
  args: ["--no-sandbox"],
});
const page = await browser.newPage();
const made = [];
for (const sound of sounds) made.push(await page.evaluate(render, sound));
process.stdout.write(JSON.stringify(made), () => process.exit(0));

async function render({ code, seconds }) {
  const RATE = 48_000;
  try {
    const audio = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
    /** Hiss that begins at a second, to be filtered: air, water, sand, breath. */
    const noise = (at = 0, length = seconds) => {
      const buffer = audio.createBuffer(1, Math.ceil(length * RATE), RATE);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      const source = new AudioBufferSourceNode(audio, { buffer });
      source.start(at);
      return source;
    };
    const make = new Function(
      "audio",
      "out",
      "noise",
      "seconds",
      `return (async () => {${code}\n})()`,
    );
    await make(audio, audio.destination, noise, seconds);
    const mix = await audio.startRendering();
    const sides = [mix.getChannelData(0), mix.getChannelData(1)];
    let peak = 0;
    for (const side of sides) for (const value of side) peak = Math.max(peak, Math.abs(value));
    if (!(peak > 0.001 && peak < Infinity)) return { error: "It is silent." };
    const wav = new DataView(new ArrayBuffer(44 + mix.length * 4));
    const write = (at, text) => {
      for (let i = 0; i < text.length; i++) wav.setUint8(at + i, text.charCodeAt(i));
    };
    write(0, "RIFF");
    wav.setUint32(4, 36 + mix.length * 4, true);
    write(8, "WAVEfmt ");
    wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true);
    wav.setUint16(22, 2, true);
    wav.setUint32(24, RATE, true);
    wav.setUint32(28, RATE * 4, true);
    wav.setUint16(32, 4, true);
    wav.setUint16(34, 16, true);
    write(36, "data");
    wav.setUint32(40, mix.length * 4, true);
    // As loud as it can be without breaking. Its volume in the film is measured and set later.
    const gain = (0.7 * 32_767) / peak;
    for (let i = 0; i < mix.length; i++) {
      wav.setInt16(44 + i * 4, sides[0][i] * gain, true);
      wav.setInt16(46 + i * 4, sides[1][i] * gain, true);
    }
    let bytes = "";
    const all = new Uint8Array(wav.buffer);
    for (let i = 0; i < all.length; i += 8192)
      bytes += String.fromCharCode(...all.subarray(i, i + 8192));
    return { wav: btoa(bytes) };
  } catch (error) {
    return { error: String(error?.message ?? error).slice(0, 300) };
  }
}
