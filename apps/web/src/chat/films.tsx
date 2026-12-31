import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { read } from "../lib/api.ts";
import { CopyText, TextLink } from "../settings/parts.tsx";
import { Button } from "../ui/button.tsx";
import { Progress } from "../ui/progress.tsx";
import { type Films, KEY, setup } from "./use-films.ts";

interface Props {
  films: Films;
  /** Goes on with what was asked before films could be made. */
  onGoOn?: () => void;
}

/** The one thing to do before films can be made here, with the button or the command that does it. */
export function FilmSetup({ films: { building, missing, failed }, onGoOn }: Props) {
  const queries = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setError(null);
    try {
      queries.setQueryData(KEY, await read(setup.$post()));
    } catch (error) {
      setError((error as Error).message);
    }
  };
  const wrong = error ?? failed;
  return (
    <section
      aria-label="Films"
      className="mx-4 mb-2 flex flex-col gap-2 rounded-dialog border border-line bg-bg-2 p-3"
    >
      <p role="status">
        {building
          ? `Setting up films. ${building.doing}.`
          : (missing?.text ?? "Films can be made now")}
        {!building && "."}
      </p>
      {building && <Progress value={building.share} label="Setting up films" />}
      {building && <p className="text-sm text-text-2">You can go on working meanwhile.</p>}
      {missing?.command && <CopyText label="command" text={missing.command} />}
      {missing?.link && <TextLink href={missing.link.url}>{missing.link.text}</TextLink>}
      {wrong && (
        <p role="alert" className="text-danger text-sm">
          {wrong}
        </p>
      )}
      {missing?.button && (
        <Button look="primary" className="self-start" onClick={() => void start()}>
          {missing.button}
        </Button>
      )}
      {!missing && !building && onGoOn && (
        <Button look="primary" className="self-start" onClick={onGoOn}>
          Go on
        </Button>
      )}
    </section>
  );
}
