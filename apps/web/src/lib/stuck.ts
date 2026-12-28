import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

const ASK_MS = 3000;
const ANSWER_WITHIN_MS = 6000;
/** Even a large file is stored and looked at in less. */
const SLOW_MS = 30_000;

const SILENT = "The server does not answer. Check that it is running and that you are online.";
const BROKEN =
  "The server has a problem and cannot prepare files now. Restart it if it is yours, or tell the person who runs it.";
const SLOW =
  "This takes longer than usual. Try again. If that does not help, remove the file and upload it again.";

async function askServer(): Promise<string | null> {
  try {
    const response = await fetch("/api/ready", { signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
    // Asked too often, which says nothing about its health.
    if (response.ok || response.status === 429) return null;
    const state = await response.json().catch(() => null);
    return state?.ok === false ? BROKEN : SILENT;
  } catch {
    return SILENT;
  }
}

export interface Stuck {
  /** What is wrong and what to do, or null while the work goes on. */
  text: string | null;
  again(): void;
}

/**
 * Watches the server while somebody waits for it to prepare files. `quick` names what should be done
 * in seconds: as long as that stays the same, nothing has moved.
 */
export function useStuck(waiting: boolean, quick: string): Stuck {
  const queries = useQueryClient();
  const [round, setRound] = useState(0);
  const [slow, setSlow] = useState(false);
  const { data } = useQuery({
    queryKey: ["server"],
    queryFn: async () => {
      const text = await askServer();
      const before = queries.getQueryData<{ text: string | null; times: number }>(["server"]);
      return { text, times: text ? (before?.times ?? 0) + 1 : 0 };
    },
    enabled: waiting,
    refetchInterval: ASK_MS,
    staleTime: 0,
    gcTime: 0,
    networkMode: "always",
  });
  // Another try gets as long as the first.
  useEffect(() => {
    setSlow(false);
    if (!quick) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [quick, round]);
  // A restart or one lost answer is over before anybody has to read about it.
  const trouble = data && data.times > 1 ? data.text : null;
  return {
    text: waiting ? (trouble ?? (slow ? SLOW : null)) : null,
    again: () => {
      setRound((n) => n + 1);
      for (const kind of ["server", "assets", "asset"])
        void queries.invalidateQueries({ queryKey: [kind] });
    },
  };
}
