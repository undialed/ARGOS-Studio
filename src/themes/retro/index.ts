// Retro: a 1-bit desktop with one orange spot ink. What it needs besides CSS is made the first time it is worn.
import "@fontsource/departure-mono/400.css";
import "./retro.css";
import { whenWorn } from "..";
import { installIcons } from "./icons";
import { install } from "./pixels";
import { atOnce } from "./keys";

whenWorn("retro", () => {
  installIcons();
  install();
  atOnce(/^retro-(blind|raise)$/);
});
