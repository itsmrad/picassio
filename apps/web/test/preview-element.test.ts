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
  isConnected = true;
  pause() {}
  load() {}
  remove() {
    this.isConnected = false;
  }
  removeAttribute() {}
  says(event: string, readyState: number, seeking = false) {
    Object.assign(this, { readyState, seeking });
    this.dispatchEvent(new Event(event));
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Stands in for the page, and answers with the elements made in it. */
function page() {
  const made: Video[] = [];
  vi.stubGlobal("document", {
    createElement: () => made[made.push(new Video()) - 1],
    body: { append() {} },
  });
  return made;
}

// The order of Firefox, when it is a little late.
test.each([
  ["in the middle", (video: Video) => video.says("canplay", 4)],
  // Where nothing follows, "canplay" need not come. Not seen in Firefox, but nobody should wait for ever.
  ["at the end", (video: Video) => Object.assign(video, { readyState: 2 })],
])(
  "a picture that comes just after the end of its search is shown, %s",
  async (_, comes) => {
    const made = page();
    const late = (video: Video) => {
      video.says("loadeddata", 1, true);
      video.says("seeked", 1);
      comes(video);
    };
    const opening = openInElement("/film", () => {});
    late(made[0]!);
    const file = await opening;
    const loading = file.load(4000);
    late(made[1]!);
    await loading;
    expect(file.held(4000)).toMatchObject({ width: 640, height: 360 });
  },
  2000,
);

test("nothing looks for the picture of a file that is closed", async () => {
  vi.useFakeTimers();
  const made = page();
  const opening = openInElement("/film", () => {});
  made[0]!.says("seeked", 4);
  const file = await opening;
  void file.load(4000);
  expect(vi.getTimerCount()).toBe(1);
  file.close();
  await vi.advanceTimersByTimeAsync(100);
  expect(vi.getTimerCount()).toBe(0);
});
