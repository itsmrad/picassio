import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { ApiError, auth } from "./lib/api.ts";
import "./lib/theme.ts";
import "./styles.css";

const queries = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
  queryCache: new QueryCache({
    // The session ended elsewhere: asking for it again shows the sign-in page.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401) auth.$store.notify("$sessionSignal");
    },
  }),
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
