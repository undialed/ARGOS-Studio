import "./cable.css";

/** A slider drawn as a capstan drum rolling along its cable. Still a normal range input underneath. */
export function Range(props: React.ComponentProps<"input"> & { min: number; max: number; value: number }) {
  const v = Math.max(0, Math.min(1, (props.value - props.min) / (props.max - props.min || 1)));
  return (
    <span className="range" style={{ "--v": v } as React.CSSProperties}>
      <i className="cable" aria-hidden />
      <input type="range" {...props} />
    </span>
  );
}
