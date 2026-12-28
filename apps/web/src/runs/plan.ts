import {
  HEAD_MS,
  NARRATOR,
  type Plan,
  spokenWords,
  TAIL_MS,
  WORDS_PER_MINUTE,
  wordsOfAll,
} from "@picassio/server/plan";

export type Scene = Plan["scenes"][number];

/** How long a scene takes to say, and a shot at least. The real voice may differ a little. */
export const sceneMs = ({ narration, shot }: Pick<Scene, "narration" | "shot">) =>
  Math.max(
    shot?.leastMs ?? 0,
    Math.round((spokenWords(narration) / WORDS_PER_MINUTE) * 60_000) + HEAD_MS + TAIL_MS,
  );

export const planMs = ({ scenes }: Pick<Plan, "scenes">) =>
  scenes.reduce((sum, scene) => sum + sceneMs(scene), 0);

/** Written again from the start: no scene still says the same, so a change to the old one is void. */
export const isRewritten = (before: Plan, now: Plan) =>
  !now.scenes.some((s) => before.scenes.some((b) => b.id === s.id && b.narration === s.narration));

export const changeScene = (plan: Plan, id: string, change: Partial<Scene>): Plan => ({
  ...plan,
  scenes: plan.scenes.map((s) => (s.id === id ? { ...s, ...change } : s)),
});

/** Other words for a scene, or for one of the people who speak in a shot. */
export function sayInstead({ shot }: Scene, index: number, words: string): Partial<Scene> {
  if (!shot) return { narration: words };
  const before = shot.says.length ? shot.says : [{ who: NARRATOR, words }];
  const says = before.map((s, i) => (i === index ? { ...s, words } : s)).filter((s) => s.words);
  return { shot: { ...shot, says }, narration: wordsOfAll(says) };
}

/** Moves a scene one place. It joins the chapter of the scene it passes, so chapters stay whole. */
export function moveScene(plan: Plan, id: string, by: 1 | -1): Plan {
  const from = plan.scenes.findIndex((s) => s.id === id);
  const passed = plan.scenes[from + by];
  if (from < 0 || !passed) return plan;
  const scenes = [...plan.scenes];
  scenes[from] = passed;
  scenes[from + by] = { ...plan.scenes[from]!, chapter: passed.chapter };
  return { ...plan, scenes };
}

/** Puts a removed scene back where it was, or at the end when the script is shorter now. */
export function restoreScene(plan: Plan, scene: Scene, index: number): Plan {
  if (plan.scenes.some((s) => s.id === scene.id)) return plan;
  return { ...plan, scenes: plan.scenes.toSpliced(index, 0, scene) };
}

export const removeScene = (plan: Plan, id: string): Plan => ({
  ...plan,
  scenes: plan.scenes.filter((s) => s.id !== id),
});
