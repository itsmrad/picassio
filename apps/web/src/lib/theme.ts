import { create } from "zustand";

export type Theme = "system" | "light" | "dark";
export const THEMES: { value: Theme; label: string }[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "Same as my computer" },
];
const KEY = "picassio.theme";
const prefersLight = matchMedia("(prefers-color-scheme: light)");

export const useTheme = create<{ theme: Theme; shown: "light" | "dark" }>(() => ({
  theme: (localStorage.getItem(KEY) as Theme | null) ?? "dark",
  /** What "system" comes down to. Canvases redraw when it changes. */
  shown: "dark",
}));

export function setTheme(theme: Theme) {
  localStorage.setItem(KEY, theme);
  useTheme.setState({ theme });
}

export const themeActions = THEMES.map(({ value, label }) => ({
  label: `Theme: ${label}`,
  short: label,
  group: "Theme",
  run: () => setTheme(value),
  checked: () => useTheme.getState().theme === value,
}));

function apply() {
  const { theme } = useTheme.getState();
  const light = theme === "light" || (theme === "system" && prefersLight.matches);
  const shown = light ? "light" : "dark";
  document.documentElement.dataset.theme = shown;
  if (shown !== useTheme.getState().shown) useTheme.setState({ shown });
}
apply();
useTheme.subscribe(apply);
prefersLight.addEventListener("change", apply);
