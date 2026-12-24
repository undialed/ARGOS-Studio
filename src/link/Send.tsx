import { useMemo } from "react";
import { GaitPath } from "../gait/path";
import { RefreshCw, Send as SendIcon } from "lucide-react";
import { IconBtn } from "../ui/Tip";
import { prepare } from "./path";
import { link, useLink } from "./store";

export function Send({ path }: { path: GaitPath }) {
  const state = useLink();
  const plan = useMemo(() => (state.ready ? prepare(path) : null), [path, state.ready]);
  const updating = state.frame?.mode === "walk" && state.open;
  const why = link.reason(updating ? "UPDATE" : "START") || plan?.reason || "";
  const label =
    state.progress !== undefined
      ? "Sending " + state.progress + "%"
      : updating
        ? "Update"
        : state.open && state.demo
          ? "Send to Demo"
          : "Send to robot";
  return (
    <IconBtn
      kind="primary"
      name={label}
      tip={why || (updating ? "Blend into this step over two seconds" : "Upload this step and start walking")}
      icon={updating ? RefreshCw : SendIcon}
      disabled={!!why}
      onClick={() => {
        if (plan) void link.upload(plan, updating).catch(() => {});
      }}
    >
      {state.progress !== undefined ? <span className="num">{state.progress}%</span> : undefined}
    </IconBtn>
  );
}
