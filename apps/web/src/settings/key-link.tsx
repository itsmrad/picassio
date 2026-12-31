import { useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { api, read } from "../lib/api.ts";

export type Provider = InferResponseType<typeof api.providers.$get>[number];

export const useProviders = () =>
  useQuery({
    queryKey: ["provider-keys"],
    queryFn: () => read(api.providers.$get()),
    // Keys are often added in another tab.
    refetchOnWindowFocus: "always",
  });

/** As the server writes them in its messages. One that is missing goes by its id. */
export const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google Gemini",
  openrouter: "OpenRouter",
  custom: "Your own service",
  fal: "fal",
  modal: "Modal",
  elevenlabs: "ElevenLabs",
  sarvam: "Sarvam",
  pexels: "Pexels",
  pixabay: "Pixabay",
};
/** Not in the list above, because messages about keys also say "this server". */
export const providerName = (id: string) =>
  id === "server" ? "This server" : (PROVIDER_NAMES[id] ?? id);

/**
 * Where to fix what a message about a key says: at the provider it names first. Read from the words,
 * because a job or an answer that failed long ago has kept nothing else.
 */
export function keyAddress(message: string): string {
  if (/your limit of|of your plan is left/.test(message)) return "/settings/usage-limits";
  if (message.includes("Claude Code")) return "/settings/connect";
  const [first] = Object.entries(PROVIDER_NAMES)
    .map(([id, name]) => ({ id, at: message.search(new RegExp(`\\b(${name}|${id})\\b`, "i")) }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at);
  return `/settings/your-keys${first ? `#${first.id}` : ""}`;
}

/** In a tab of its own, so that nothing half done here is lost. */
export const openKeys = (message: string) => window.open(keyAddress(message), "_blank", "noopener");

const PLACE = "Settings";
export const saysSettings = (message: string) => message.includes(PLACE);

/** A message from the server. "Settings" in it leads to the key it is about. */
export function KeyMessage({ children: message }: { children: string }) {
  const at = message.indexOf(PLACE);
  if (at < 0) return message;
  return (
    <>
      {message.slice(0, at)}
      <a
        href={keyAddress(message)}
        target="_blank"
        rel="noreferrer"
        className="font-medium underline underline-offset-2 hover:no-underline"
      >
        {PLACE}
        <span className="sr-only"> (opens a new tab)</span>
      </a>
      {message.slice(at + PLACE.length)}
    </>
  );
}
