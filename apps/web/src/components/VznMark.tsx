import type { SVGProps } from "react";

// The VZN pixel "V" from the app icon: a 5x5 grid with lit cells.
const CELLS: ReadonlyArray<readonly [number, number, "blue" | "violet" | "green"]> = [
  [0, 0, "blue"],
  [4, 0, "blue"],
  [0, 1, "blue"],
  [4, 1, "blue"],
  [1, 2, "violet"],
  [3, 2, "violet"],
  [1, 3, "violet"],
  [3, 3, "violet"],
  [2, 4, "green"],
];

const COLORS = { blue: "#6aa6ff", violet: "#a78bfa", green: "#3ecf8e" } as const;

export function VznMark({
  colored = false,
  ...props
}: SVGProps<SVGSVGElement> & { readonly colored?: boolean }) {
  return (
    <svg {...props} viewBox="0 0 50 50" xmlns="http://www.w3.org/2000/svg">
      {CELLS.map(([x, y, tone]) => (
        <rect
          key={`${x}-${y}`}
          x={x * 10 + 0.5}
          y={y * 10 + 0.5}
          width={9}
          height={9}
          rx={2.5}
          fill={colored ? COLORS[tone] : "currentColor"}
        />
      ))}
    </svg>
  );
}
