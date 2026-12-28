import { html, raw } from "hono/html";
import type { assets } from "../db/schema.ts";

type Video = Pick<typeof assets.$inferSelect, "source" | "projectId" | "mime">;
/** Only an export says where on the timeline its first picture was. A GIF has no time to ask for. */
export const takesComments = ({ source, projectId, mime }: Video) =>
  source === "export" && projectId !== null && mime !== "image/gif";

/** The page allows exactly this script. */
export const SCRIPT = `
const form = document.querySelector("form");
const video = document.querySelector("video");
const { name, text, send } = form.elements;
const said = form.querySelector("[role=status]");
const clock = (s) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
video.addEventListener("timeupdate", () => {
  form.querySelector("h2 span").textContent = clock(video.currentTime);
});
text.addEventListener("focus", () => video.pause());
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  // Not disabled, which would take the focus away.
  if (send.hasAttribute("aria-disabled")) return;
  send.setAttribute("aria-disabled", "true");
  const body = { name: name.value, text: text.value, atMs: Math.round(video.currentTime * 1000) };
  try {
    const answer = await fetch(location.pathname.replace(/\\/$/, "") + "/comments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (answer.ok) text.value = "";
    said.textContent = answer.ok
      ? "Sent. Only the owner of the video sees it."
      : (await answer.json()).error.message;
  } catch {
    said.textContent = "Your comment was not sent. Check your connection and try again.";
  }
  send.removeAttribute("aria-disabled");
});
`;

export const form = html`<form>
    <h2>Comment at <span>0:00</span></h2>
    <label>Your name <input name="name" required maxlength="60" autocomplete="name" /></label>
    <label>Comment <textarea name="text" required maxlength="1000"></textarea></label>
    <button name="send">Send</button>
    <p role="status"></p>
  </form>
  <script>${raw(SCRIPT)}</script>`;
