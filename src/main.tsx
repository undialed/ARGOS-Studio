import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/victor-mono";
import "./styles.css";
import "./look.css";
import { MainShell } from "./shell/MainShell";
import "./themes/retro";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MainShell />
  </React.StrictMode>,
);
