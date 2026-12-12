import { createRoot } from "react-dom/client";
import { App } from "./App";
import { TrayPopover } from "./components/TrayPopover";
import "./styles.css";
import "./components/SessionDetails.css";
import "./components/SessionStream.css";
import "./workspace.css";
import "./components/SessionWorkspace.css";

const el = document.getElementById("root");
if (el) {
  const isPopover =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("mode") === "popover";
  createRoot(el).render(isPopover ? <TrayPopover /> : <App />);
}
