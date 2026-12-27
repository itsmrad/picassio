import { QueryClient } from "@tanstack/react-query";

/** One per account, so that nobody sees what the account before them had loaded. */
export const createQueries = () =>
  new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });
