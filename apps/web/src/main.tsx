import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import "./index.css";
import { routes } from "./routes.tsx";

// A page restored from the back/forward cache still shows what it showed,
// perhaps for an account that has signed out since. Start again.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) window.location.reload();
});

const queryClient = new QueryClient({
  defaultOptions: {
    // A failure is shown at once, with a way to try again. "always": without a
    // network a request fails, where by default it would wait in silence.
    queries: { retry: false, networkMode: "always" },
    mutations: { networkMode: "always" },
  },
});
const router = createBrowserRouter(routes);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
