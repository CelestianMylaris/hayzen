import "../styles/allo.css";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/inter";
import "../styles/theme.css";
import "./ipad.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { IpadApp } from "./IpadApp";
import { installPenTracker } from "./palm";
import { setClockFormat } from "~/lib/format";

const root = document.getElementById("root");
// The iPad and phone always wear the stock folder look.
document.documentElement.toggleAttribute("data-folder", true);
if (!root) throw new Error("Missing #root");

// The chrome follows the iPad's appearance; pages stay white paper either way.
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const applyScheme = () => document.documentElement.classList.toggle("dark", dark.matches);
applyScheme();
dark.addEventListener("change", applyScheme);

// Paired devices can't read the desktop's settings, so times follow the browser's language.
setClockFormat(
  new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ? "12h" : "24h",
);

// Before any page renders: the Pencil-vs-hand rules need to have seen every pointer.
installPenTracker();

createRoot(root).render(
  <StrictMode>
    <IpadApp />
  </StrictMode>,
);
