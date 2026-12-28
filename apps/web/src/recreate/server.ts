import type { RecipeChange } from "@picassio/server/recipe";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, read } from "../lib/api.ts";
import type { First, Mine, Recreation } from "./recipe.ts";

const styles = api.styles[":id"];
const example = styles.examples[":exampleId"];
const paramOf = (id: string) => {
  const [styleId = "", exampleId = ""] = id.split(".");
  return { id: styleId, exampleId };
};
const keyOf = (id: string) => ["recreation", id];
const emptyMine = (): Mine => ({ about: "", sameStory: false, cast: {} });

// shortcut: story choices and the project link live in this browser; save them on the example when it has these fields.
function kept(id: string): { mine: Mine; projectId: string | null } {
  try {
    return JSON.parse(localStorage.getItem(`picassio.recreate.${id}`) ?? "null") ?? { mine: emptyMine(), projectId: null };
  } catch {
    return { mine: emptyMine(), projectId: null };
  }
}
function keep(id: string, change: Partial<ReturnType<typeof kept>>) {
  try { localStorage.setItem(`picassio.recreate.${id}`, JSON.stringify({ ...kept(id), ...change })); } catch {}
}

export const useRecipeLimits = () => useQuery({
  queryKey: ["recipe-limits"],
  queryFn: () => read(api.styles.recipe.$get()),
  staleTime: Number.POSITIVE_INFINITY,
});

export const useRecreations = () => useQuery({
  queryKey: ["recreations"],
  queryFn: async () => {
    const all = await read(api.styles.$get());
    const candidates = await Promise.all(all.filter((s) => s.examples === 1).map((s) => read(styles.$get({ param: { id: s.id } }))));
    return candidates.flatMap((style) => {
      const item = style.examples[0];
      return item?.hasRecipe ? [{ id: `${style.id}.${item.id}`, name: item.name, updatedAt: style.updatedAt }] : [];
    });
  },
});

async function load(id: string): Promise<Recreation> {
  const param = paramOf(id);
  const item = await read(example.$get({ param }));
  const job = !item.hasRecipe && item.jobId ? await read(api.jobs[":id"].$get({ param: { id: item.jobId } })) : null;
  const recipe = item.analysis?.recipe ?? null;
  const running = job?.status === "queued" || job?.status === "running";
  const failed = item.status === "failed" || (!running && !recipe);
  return {
    id, name: item.name, recipe, ...kept(id),
    status: failed ? "failed" : recipe ? "ready" : "reading",
    progress: job?.progress ?? 0,
    message: job?.message ?? null,
    error: item.error ?? job?.error ?? (item.notes.join(" ") || null),
    canRetry: item.canRetry,
  };
}
export const useRecreation = (id: string) => useQuery({
  queryKey: keyOf(id), queryFn: () => load(id),
  refetchInterval: ({ state }) => state.data?.status === "reading" ? 1000 : false,
});

/** Changes to the same part must reach the server in the order they were made. */
export function useChange(id: string) {
  const queries = useQueryClient();
  const queryKey = keyOf(id);
  return useMutation({
    scope: { id },
    mutationFn: (json: RecipeChange) => read(example.recipe.$patch({param:paramOf(id), json})),
    onMutate: async (patch) => {
      await queries.cancelQueries({queryKey});
      queries.setQueryData<Recreation>(queryKey, (old) => {
        if (!old?.recipe) return old;
        const sure = { ...old.recipe.sure };
        for(const part of Object.keys(patch) as (keyof RecipeChange)[]) sure[part] = {sure:1, unclear:""};
        return { ...old, recipe: {...old.recipe, ...patch, sure} };
      });
    },
    onSettled: () => queries.invalidateQueries({queryKey}),
  });
}

export function useStory(id: string) {
  const queries = useQueryClient();
  return (mine: Mine) => {
    keep(id,{mine});
    queries.setQueryData<Recreation>(keyOf(id), (old) => old && {...old, mine});
  };
}

export async function addVideo(from: { url: string } | { assetId: string }) {
  const style = await read(api.styles.$post({ json: { name: "My reference video" } }));
  try {
    const item = await read(styles.examples.$post({ param: { id: style.id }, json: { ...from, recipe: true } }));
    return { id: `${style.id}.${item.id}` };
  } catch (error) {
    await read(styles.$delete({ param: { id: style.id } }));
    throw error;
  }
}
export const readAgain = (id: string) => read(example.retry.$post({ param: paramOf(id) }));
export const usePrice = (id: string, mine: Mine, clips: boolean, first: First) => useQuery({
  queryKey: ["recreate-price", id, mine, clips, first],
  queryFn: () => read(example.make.estimate.$post({ param: paramOf(id), json: { mine, clips, first } })),
  staleTime: 0,
});
export async function make(id: string, json: { mine: Mine; clips: boolean; first: First; budgetUsd: number }) {
  const made = await read(example.make.$post({ param: paramOf(id), json }));
  keep(id, { projectId: made.projectId });
  return made;
}
export const pictureOf = (id: string, shotId: string) => example.shots[":shotId"].$path({ param: { ...paramOf(id), shotId } });
