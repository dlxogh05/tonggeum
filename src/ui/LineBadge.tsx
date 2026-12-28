import type { Line } from "../network/format.ts";
import { lineColors, lineLabel } from "./lines.ts";
import "./LineBadge.css";

export function LineBadge({ line }: { line: Line }) {
  const label = lineLabel(line);
  return (
    <span className="line-badge" data-round={label.length === 1 || undefined} style={lineColors(line)}>
      {label}
      {label !== line.name && <span className="visually-hidden">호선</span>}
    </span>
  );
}
