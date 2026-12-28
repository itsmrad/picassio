import { part } from "../ui/part.tsx";

/** Shown by main.tsx on its own to a visitor, and by app.tsx once somebody has signed out. */
export const Landing = part(async () => (await import("./landing-page.tsx")).LandingPage, null);
