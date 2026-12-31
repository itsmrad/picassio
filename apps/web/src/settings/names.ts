import type { Action } from "../ui/shortcuts.ts";

/**
 * The parts of Settings, in order. `id` is the last part of the address, such as /settings/account.
 * The pages themselves load later, so Ctrl+K reads only this.
 */
export const SETTINGS = [
  { id: "account", label: "Account", also: "email password delete" },
  { id: "appearance", label: "Appearance", also: "theme" },
  { id: "your-keys", label: "Your keys", also: "provider AI models" },
  { id: "usage-limits", label: "Usage limits", also: "steps unlimited money plan stop" },
  { id: "spending", label: "Spending", also: "cost money limit" },
  { id: "api-keys", label: "API keys", also: "" },
  { id: "webhooks", label: "Webhooks", also: "" },
  { id: "connect", label: "Claude Code and Codex", also: "connect terminal token subscription" },
] as const;
export type SettingsId = (typeof SETTINGS)[number]["id"];

export const settingsActions = (go: (path: string) => void): Action[] =>
  SETTINGS.map(({ id, label, also }) => ({
    label: `Settings: ${label}`,
    short: label,
    also,
    group: "Settings",
    run: () => go(`/settings/${id}`),
  }));
