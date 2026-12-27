/** Outside services that take a key. `envKey` names this server's own key, if it has one. */
export const PROVIDERS = {
  anthropic: { label: "Anthropic", envKey: "ANTHROPIC_API_KEY" },
  fal: { label: "fal", envKey: "FAL_KEY" },
  elevenlabs: { label: "ElevenLabs", envKey: "ELEVENLABS_API_KEY" },
  sarvam: { label: "Sarvam", envKey: "SARVAM_API_KEY" },
} as const;

export type ProviderId = keyof typeof PROVIDERS;
export const isProvider = (id: string): id is ProviderId => Object.hasOwn(PROVIDERS, id);
