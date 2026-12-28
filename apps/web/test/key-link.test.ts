import { expect, test } from "vitest";
import { keyAddress } from "../src/settings/key-link.tsx";

test("a message about Claude Code leads to its token", () => {
  const message =
    "Your token for Claude Code has expired, so make a new one and add it in Settings.";
  expect(keyAddress(message)).toBe("/settings/connect");
});

test.each([
  ["Add a key for ElevenLabs in Settings to use Eleven v4 Turbo.", "#elevenlabs"],
  ["Add a key for ElevenLabs or Sarvam in Settings to make transcripts.", "#elevenlabs"],
  ["Google Gemini did not accept the key. Check it in Settings.", "#google"],
  [
    "This server's anthropic allowance is used up. Add your own key in Settings to continue.",
    "#anthropic",
  ],
  ["Add a key for OpenRouter in Settings to use this model.", "#openrouter"],
  ["Add a free Pexels or Pixabay key in Settings to search there.", "#pexels"],
  [
    "Your saved key for Your own service can no longer be read. Add it again in Settings.",
    "#custom",
  ],
  ["The model's provider refused the key. Check it in Settings.", ""],
  ["A false start. See Settings.", ""],
])("%s leads to the right key", (message, row) => {
  expect(keyAddress(message)).toBe(`/settings/your-keys${row}`);
});
