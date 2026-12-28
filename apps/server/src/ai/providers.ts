/** Outside services that take a key. `envKey` names this server's own key, if it can have one. */
export const PROVIDERS = {
  anthropic: {
    label: "Anthropic",
    envKey: "ANTHROPIC_API_KEY",
    makes: ["text"],
    keyUrl: "https://platform.claude.com/settings/keys",
  },
  openai: {
    label: "OpenAI",
    envKey: "OPENAI_API_KEY",
    makes: ["text", "image"],
    keyUrl: "https://platform.openai.com/api-keys",
  },
  google: {
    label: "Google Gemini",
    envKey: "GEMINI_API_KEY",
    makes: ["text", "image"],
    keyUrl: "https://aistudio.google.com/apikey",
  },
  openrouter: {
    label: "OpenRouter",
    envKey: "OPENROUTER_API_KEY",
    makes: ["text"],
    keyUrl: "https://openrouter.ai/settings/keys",
  },
  custom: { label: "Your own service", envKey: null, makes: ["text"], keyUrl: null },
  fal: {
    label: "fal",
    envKey: "FAL_KEY",
    makes: ["image", "video", "music", "sfx"],
    keyUrl: "https://fal.ai/dashboard/keys",
  },
  modal: {
    label: "Modal",
    envKey: "MODAL_KEY",
    makes: ["video"],
    keyUrl: "https://modal.com/settings/proxy-auth-tokens",
  },
  elevenlabs: {
    label: "ElevenLabs",
    envKey: "ELEVENLABS_API_KEY",
    makes: ["voice", "transcript", "music", "sfx"],
    keyUrl: "https://elevenlabs.io/app/settings/api-keys",
  },
  sarvam: {
    label: "Sarvam",
    envKey: "SARVAM_API_KEY",
    makes: ["voice", "transcript"],
    keyUrl: "https://dashboard.sarvam.ai",
  },
  pexels: {
    label: "Pexels",
    envKey: "PEXELS_API_KEY",
    makes: ["stock"],
    keyUrl: "https://www.pexels.com/api/",
  },
  pixabay: {
    label: "Pixabay",
    envKey: "PIXABAY_API_KEY",
    makes: ["stock"],
    keyUrl: "https://pixabay.com/api/docs/",
  },
  /** Free pictures, made here. In place of a key it has the folder with the program and its model. */
  server: { label: "This server", envKey: "LOCAL_PICTURES", makes: ["image"], keyUrl: null },
} as const;

export type ProviderId = keyof typeof PROVIDERS;
/** Those that people can add a key for. */
export type KeyProviderId = Exclude<ProviderId, "server">;
export const PROVIDER_IDS = Object.keys(PROVIDERS).filter((id) => id !== "server") as [
  KeyProviderId,
  ...KeyProviderId[],
];
