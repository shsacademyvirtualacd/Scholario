import "./utils/requestTracker";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "katex/dist/katex.min.css";
import "./index.css";
import AppRouter from "./app/router";
import ErrorBoundary from "./components/common/ErrorBoundary";
import NetworkStatus from "./components/common/NetworkStatus";
import UpdatePrompt from "./components/common/UpdatePrompt";
import { startClassClock } from "./lib/classClock";
import { registerServiceWorker } from "./lib/serviceWorkerRegistration";

// Ignore preferences saved by versions that supported site-wide themes.
document.documentElement.classList.remove('dark');
document.documentElement.removeAttribute('data-theme');
try {
  localStorage.removeItem('scholario_theme');
  localStorage.removeItem('scholario_theme_mode');
} catch {
  // Restricted storage does not affect the light appearance.
}

// Initialize service worker with update detection & stale-cache protection
registerServiceWorker();
startClassClock();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <AppRouter />
      <NetworkStatus />
      <UpdatePrompt />
    </ErrorBoundary>
  </StrictMode>
);
