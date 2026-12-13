import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, keepPreviousData } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";

import App from "./App.tsx";
import { DdragonProvider } from "./ddragon/DdragonProvider.tsx";
import "./index.css";

// keepPreviousData: when a filter changes, the screen keeps showing the current
// data until the new data arrives, instead of emptying and redrawing (the
// header shows "Updating…" meanwhile).
// staleTime: the data only changes when the extractor runs, so what is already
// loaded is reused for 5 minutes instead of refetched every time a tab or
// section is opened again.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: 1, placeholderData: keepPreviousData, staleTime: 5 * 60_000 },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <DdragonProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </DdragonProvider>
    </QueryClientProvider>
  </StrictMode>,
);
