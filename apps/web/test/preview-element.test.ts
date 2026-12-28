import { afterEach, expect, test, vi } from "vitest";
import { openInElement } from "../src/preview/element-media.ts";

/** A video element that says what the test tells it to. */
class Video extends EventTarget {
  seeking = true;
  readyState = 0;
  videoWidth = 640;
  videoHeight = 360;
  style = {};
  error = null;
  pause() {}
  load() {}
  remove() {}
  removeAttribute() {}
  says(event: string, readyState: number, seeking = false) {
    Object.assign(this, { readyState, seeking });
    this.dispatchEvent(new Event(event));
  }
}
afterEach(() => vi.unstubAllGlobals());

test("a picture that comes just after the end of its search is shown", async () => {
  const made: Video[] = [];
  vi.stubGlobal("document", {
    createElement: () => made[made.push(new Video()) - 1],
    body: { append() {} },
  });
  // The order of Firefox, when it is a little late.
  const late = (video: Video) => {
    video.says("loadeddata", 1, true);
    video.says("seeked", 1);
    video.says("canplay", 4);
  };
  const opening = openInElement("/film", () => {});
  late(made[0]!);
  const file = await opening;
  const loading = file.load(4000);
  late(made[1]!);
  await loading;
  expect(file.held(4000)).toMatchObject({ width: 640, height: 360 });
}, 2000);
