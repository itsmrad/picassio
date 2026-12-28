import { expect, test } from "@playwright/test";
import { signUp } from "./helpers.ts";

test("a script that got into a page does not run, and cannot send anything away", async ({
  page,
}) => {
  await signUp(page);
  let left = 0;
  await page.route("https://elsewhere.example/**", (route) => {
    left++;
    return route.fulfill({ contentType: "text/javascript", body: "window.ran = true" });
  });
  const outcome = await page.evaluate(async () => {
    const inline = document.createElement("script");
    inline.textContent = "window.ran = true";
    const foreign = document.createElement("script");
    foreign.src = "https://elsewhere.example/a.js";
    const ended = new Promise((resolve) => {
      foreign.onload = foreign.onerror = resolve;
    });
    document.body.append(inline, foreign);
    document.body.insertAdjacentHTML("beforeend", `<b onclick="window.ran = true" id="bait"></b>`);
    document.getElementById("bait")!.click();
    await ended;
    const image = new Image();
    image.src = "https://elsewhere.example/a.png";
    await image.decode().catch(() => {});
    const sent = await fetch("https://elsewhere.example/").then(
      () => true,
      () => false,
    );
    return { ran: "ran" in window, sent };
  });
  expect(outcome).toEqual({ ran: false, sent: false });
  expect(left).toBe(0);
});
