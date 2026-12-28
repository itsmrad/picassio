import { expect, test, vi } from "vitest";
import { listen } from "../src/lib/events.ts";

class FakeSource extends EventTarget {
  static readonly CLOSED = 2;
  static readonly all: FakeSource[] = [];
  readyState = 1;
  readonly url: string;
  onerror?: (event: Event) => void;
  constructor(url: string) {
    super();
    this.url = url;
    this.addEventListener("error", (event) => this.onerror?.(event));
    FakeSource.all.push(this);
  }
  close() {
    this.readyState = FakeSource.CLOSED;
  }
}

test("connects again after an error page, from the last event it saw", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("EventSource", FakeSource);
  const seen: unknown[] = [];
  const onOpen = vi.fn();
  const onRefused = vi.fn();
  const stop = listen("prj_1", { job: (event) => seen.push(event) }, onOpen, onRefused);
  const [first] = FakeSource.all;
  // Something may have changed before the first connection too.
  first!.dispatchEvent(new Event("open"));
  expect(onOpen).toHaveBeenCalledTimes(1);
  first!.dispatchEvent(new MessageEvent("job", { data: '{"id":"a"}', lastEventId: "41" }));
  expect(seen).toEqual([{ type: "job", id: "a" }]);

  // The browser is still trying by itself.
  first!.dispatchEvent(new Event("error"));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(FakeSource.all).toHaveLength(1);
  expect(onRefused).not.toHaveBeenCalled();

  first!.close();
  first!.dispatchEvent(new Event("error"));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(onRefused).toHaveBeenCalledTimes(1);
  expect(FakeSource.all[1]!.url).toBe("/api/events?projectId=prj_1&after=41");
  FakeSource.all[1]!.dispatchEvent(new Event("open"));
  expect(onOpen).toHaveBeenCalledTimes(2);

  FakeSource.all[1]!.close();
  FakeSource.all[1]!.dispatchEvent(new Event("error"));
  stop();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(FakeSource.all).toHaveLength(2);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
