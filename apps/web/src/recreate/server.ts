import type { Recipe, RecipeChange } from "@picassio/server/recipe";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, read } from "../lib/api.ts";
import {
  type Analysis,
  addExample,
  createStyle,
  type Example,
  removeStyle,
  useAnalyses,
  useStyle,
  useStyles,
} from "../styles-ui/server.ts";
import { toast } from "../ui/toast.tsx";
import type { First, Mine } from "./recipe.ts";

/**
 * The only file that knows how the server spells this. A video to make one like is an example of a
 * style, read together with its recipe.
 */

const example = api.styles[":id"].examples[":exampleId"];

/** What may be read, and the most it costs. */
export const useLimits = () =>
  useQuery({
    queryKey: ["recipe-limits"],
    queryFn: () => read(api.styles.recipe.$get()),
    staleTime: Number.POSITIVE_INFINITY,
  });

/** What reading a video will probably cost. Of a link nobody knows the length yet. */
export const useReadingPrice = (known: { durationMs?: number } = {}) =>
  useQuery({
    queryKey: ["reading-price", known.durationMs],
    queryFn: async () => {
      const query = known.durationMs ? { durationMs: String(known.durationMs) } : {};
      const { usd, lengthKnown } = await read(api.styles.recipe.estimate.$get({ query }));
      const [low, high] = [usd.low, usd.high].map((price) => `$${price.toFixed(2)}`);
      const range = low === high ? high : `${low} to ${high}`;
      return `${lengthKnown ? "about" : "usually"} ${range}`;
    },
  });

/** Whether anything here can make pictures for this person. Undefined until that is known. */
export function useMakesPictures() {
  const { data } = useQuery({
    queryKey: ["picture-models"],
    queryFn: () => read(api.generate.models.$get({ query: { kind: "image" } })),
    // The person may be back from adding a key in another tab.
    refetchOnWindowFocus: "always",
  });
  return data?.some((model) => model.available && !model.references?.image?.min);
}

/** The videos that were begun before, newest first. */
export function useStarted() {
  const { data } = useStyles();
  return data?.filter((style) => style.recreates) ?? [];
}

const FIRST_NAME = "Like a video I found";
/** Starts reading a video, and answers the id of the style that keeps it. */
export async function begin(from: { url: string } | { assetId: string }): Promise<string> {
  const style = await createStyle({ name: FIRST_NAME });
  try {
    await addExample(style.id, { ...from, recipe: true });
  } catch (error) {
    // An empty style would be left behind.
    await removeStyle(style.id).catch(() => {});
    throw error;
  }
  return style.id;
}
/** Until the person or the kind of video has given it a better one. */
export const isUnnamed = (name: string) => name === FIRST_NAME;

/** The style, and the video in it to make one like. */
export function useRecreation(id: string) {
  const style = useStyle(id);
  const analyses = useAnalyses(style.data ?? NO_EXAMPLES);
  const examples = style.data?.examples ?? [];
  const video = examples.find((e) => e.hasRecipe) ?? examples.at(-1);
  const analysis = video && analyses.get(video.id);
  return { style, video, analysis, recipe: analysis?.recipe };
}
const NO_EXAMPLES = { id: "", examples: [] as Example[] };

/** Corrects a recipe. It shows at once, and the changes are saved one after another. */
export function useCorrect(styleId: string, video: Example) {
  const queries = useQueryClient();
  const key = ["style-example", video.id, video.canRetry];
  const show = (recipe: Partial<Recipe>) =>
    queries.setQueryData<{ analysis: Analysis | null }>(
      key,
      (old) =>
        old?.analysis?.recipe && {
          ...old,
          analysis: { ...old.analysis, recipe: { ...old.analysis.recipe, ...recipe } },
        },
    );
  const saving = ["correct", video.id];
  const { mutate } = useMutation({
    mutationKey: saving,
    scope: { id: saving.join(" ") },
    mutationFn: (json: RecipeChange) =>
      read(example.recipe.$patch({ param: { id: styleId, exampleId: video.id }, json })),
    onSuccess: (saved) => {
      // A later change is on the screen already, and its own answer follows.
      if (queries.isMutating({ mutationKey: saving }) === 1) show(saved);
    },
    onError: (error) => {
      toast(error.message, { kind: "error" });
      void queries.invalidateQueries({ queryKey: key });
    },
  });
  return (change: RecipeChange, now: Partial<Recipe>) => {
    show({ ...change, ...now });
    mutate(change);
  };
}

export const pictureOf = (styleId: string, exampleId: string, shotId: string) =>
  `/api/styles/${styleId}/examples/${exampleId}/shots/${shotId}`;

interface Wanted {
  mine: Mine;
  /** Makes the shots that move in the video move in the new one too, which costs more. */
  clips: boolean;
}
/** What the server takes: only what was said, and no picture without a yes. */
const asked = ({ mine, clips }: Wanted) => {
  const cast = Object.entries(mine.cast).map(([id, { words, pictures, allowed }]) => [
    id,
    { words, pictures: allowed ? pictures : [] },
  ]);
  return { clips, mine: { ...mine, cast: Object.fromEntries(cast) } };
};

/** What making it costs. A correction that is still being saved can change that. */
export function usePrice(styleId: string, exampleId: string, wanted: Wanted, ready: boolean) {
  const saving = useIsMutating({ mutationKey: ["correct", exampleId] }) > 0;
  const price = useQuery({
    queryKey: ["recreate-price", exampleId, wanted],
    enabled: ready && !saving,
    staleTime: 0,
    queryFn: () =>
      read(example.make.estimate.$post({ param: { id: styleId, exampleId }, json: asked(wanted) })),
  });
  return { ...price, current: !saving && !price.isFetching && !price.error };
}

interface Start {
  first: First;
  /** Without a stop to read the script. */
  justMakeIt: boolean;
  budgetUsd: number;
}
/** What is asked for when the person presses the button. */
export type Asked = Wanted & Start;

export const make = (
  styleId: string,
  exampleId: string,
  { key, first, justMakeIt, budgetUsd, ...wanted }: Asked & { key: string },
) =>
  read(
    example.make.$post(
      {
        param: { id: styleId, exampleId },
        json: { ...asked(wanted), first, justMakeIt, budgetUsd },
      },
      // Pressing twice, or again after a lost answer, starts one video.
      { headers: { "idempotency-key": key } },
    ),
  );
