import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import ErrorBoundary from "./components/ErrorBoundary";
import SetupProblem from "./components/SetupProblem";
import { AuthProvider } from "./lib/auth";
import { missingSettings } from "./lib/supabase";
import { reloadOnStaleScreen } from "./lib/staleScreen";
import "./styles.css";

window.addEventListener("vite:preloadError", (e) => reloadOnStaleScreen(e));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {missingSettings.length > 0 ? (
      <SetupProblem missing={missingSettings} />
    ) : (
      <ErrorBoundary>
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </ErrorBoundary>
    )}
  </StrictMode>,
);
