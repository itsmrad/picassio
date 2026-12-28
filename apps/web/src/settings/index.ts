import { ApiKeys } from "./api-keys.tsx";
import { Connect } from "./connect.tsx";
import { Webhooks } from "./webhooks.tsx";

/** The parts of Settings about keys and money. */
export const sections = [
  { id: "api-keys", label: "API keys", Section: ApiKeys },
  { id: "webhooks", label: "Webhooks", Section: Webhooks },
  { id: "connect", label: "Claude Code and Codex", Section: Connect },
];
