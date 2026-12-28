import type { Recipe, RecipePart } from "@picassio/server/recipe";
import { CircleHelp } from "lucide-react";
import { clock } from "../chat/words.ts";
import { Button } from "../ui/button.tsx";
import { guesses, shotAt } from "./recipe.ts";
import { ShotPicture } from "./shot-picture.tsx";

interface Props {
  picture(shotId: string): string;
  recipe: Recipe;
  part: RecipePart;
  onRight(): void;
}

/** Marks a guess, with the moment it comes from. Changing the part, or saying yes, ends it. */
export function NotSure({ picture, recipe, part, onRight }: Props) {
  if (!guesses(recipe).includes(part)) return null;
  const { unclear, atMs } = recipe.sure[part];
  return (
    <div className="mb-3 flex max-w-160 items-center gap-3 rounded-dialog bg-bg-2 p-2 pl-3">
      <CircleHelp aria-hidden className="size-4 shrink-0 text-warn" />
      <p className="min-w-0 flex-1">
        <span className="font-medium text-warn">Not sure. </span>
        {unclear || "This is a guess. Change it if it is wrong."}
      </p>
      {atMs !== undefined && (
        <ShotPicture
          alt={`The video at ${clock(atMs)}`}
          src={picture(shotAt(recipe, atMs).id)}
          aspect={recipe.aspect}
          className="h-14"
        />
      )}
      <Button onClick={onRight}>It is right</Button>
    </div>
  );
}
