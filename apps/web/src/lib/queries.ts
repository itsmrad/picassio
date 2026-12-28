import { QueryClient, type QueryKey } from "@tanstack/react-query";

/** One per account, so that nobody sees what the account before them had loaded. */
export const createQueries = () =>
  new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

/**
 * Reads again after a change. Invalidating alone keeps a first read that is still on its way, and
 * its answer can be from before the change.
 */
export async function readAgain(queries: QueryClient, queryKey: QueryKey) {
  await queries.cancelQueries({ queryKey });
  await queries.invalidateQueries({ queryKey });
}

/** Call after putting news into a list: an answer still on its way can be from before the news. */
export function dropOldAnswer(queries: QueryClient, queryKey: QueryKey) {
  if (queries.isFetching({ queryKey })) void readAgain(queries, queryKey);
}
