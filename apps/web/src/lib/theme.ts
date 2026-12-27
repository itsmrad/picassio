import { create } from "zustand";

export type Theme = "system" | "light" | "dark";
export const THEMES: { value: Theme; label: string }[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "Same as my computer" },
];
const KEY = "picassio.theme";
const prefersLight = matchMedia("(prefers-color-scheme: light)");

export const useTheme = create<{ theme: Theme }>(() => ({
  theme: (localStorage.getItem(KEY) as Theme | null) ?? "dark",
}));

export function setTheme(theme: Theme) {
  localStorage.setItem(KEY, theme);
  useTheme.setState({ theme });
}

function apply() {
  const { theme } = useTheme.getState();
  const light = theme === "light" || (theme === "system" && prefersLight.matches);
  document.documentElement.dataset.theme = light ? "light" : "dark";
}
apply();
useTheme.subscribe(apply);
prefersLight.addEventListener("change", apply);
