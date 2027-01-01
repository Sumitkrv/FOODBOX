import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import "./index.css";

import Site from "./Site.jsx";
import { queryClient } from "./lib/query-client.js";

// One route for the whole website: `App` keeps the list of pages. This kind of router lets the
// admin forms warn before unsaved changes are lost, also with the "Back" button.
const router = createBrowserRouter([{ path: "*", element: <Site /> }]);

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
