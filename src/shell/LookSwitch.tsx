// The icon at the foot of the sidebar that swaps the app's look.
import { useEffect } from "react";
import { link } from "../link/store";
import { useLook } from "../themes";
import { LookIcon } from "../ui/icons";
import { IconBtn } from "../ui/Tip";
import { atOnce, change, fade, letters } from "./change";
import { flip } from "./flip";

let last = -1e9;
function swap(e: React.MouseEvent, other: "retro" | "original") {
  const now = performance.now(), { open, connecting } = link.get();
  if (e.detail && now - last < 250) return; // the second half of a double click
  last = now;
  if (!e.detail || open || connecting) return atOnce(other);
  change(matchMedia("(prefers-reduced-motion: reduce)").matches ? fade : flip, e.currentTarget);
}

export function LookSwitch() {
  const other = useLook() === "retro" ? "original" : "retro";
  useEffect(() => void letters(other), [other]); // the other look's letters are there before anyone asks for it
  return (
    <div className="look-switch">
      <IconBtn name={other === "retro" ? "Retro look" : "Original look"} icon={LookIcon} onClick={(e) => swap(e, other)} />
    </div>
  );
}
