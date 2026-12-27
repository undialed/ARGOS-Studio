// Every icon in the app, drawn to sit beside Victor Mono: thin even stems, square ends, small feet, and a round dot like
// the one on its i. 24 px grid. The dot turns orange when what it stands for is on (look.css).
import type { ReactNode, SVGProps } from "react";
import { useLook } from "../themes";

export type IconProps = SVGProps<SVGSVGElement> & { size?: number };
export type Icon = (p: IconProps) => ReactNode;
type Dot = [x: number, y: number, r?: number];

/** Retro's pixel drawings of these icons (themes/retro/icons.ts). */
export const pixels = new Map<Icon, Icon>();

const draw = (d: string, ...dots: Dot[]): Icon => function icon(props) {
  const look = useLook(), other = look === "retro" && pixels.get(icon);
  if (other) return other(props);
  const { size = 18, ...rest } = props;
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeMiterlimit={6} {...rest}>
    <path d={d} />
    {dots.map(([x, y, r = 2]) => <circle key={`${x} ${y}`} className="dot" cx={x} cy={y} r={r} />)}
  </svg>;
};

// ---------- the five screens
export const LiveIcon = draw("M3 14H7L10 4.5L13.5 19.5L15.5 14H17", [20, 14]);
export const MotionIcon = draw("M6 14.5V14C6 9.2 8 6 12 6S18 9.2 18 14V18.5M9.5 18.5H21", [6, 18.5]); // the foot's path
export const TuneIcon = draw("M6 3.5V20.5M12 11V20.5M18 3.5V20.5M3.5 15H8.5M15.5 9H20.5", [12, 6]);
export const SimIcon = draw("M12 3L19 7.2V16.8L12 21L5 16.8V7.2ZM5 7.2L9.4 10.2M19 7.2L14.6 10.2M12 15.4V21", [12, 12]);
export const WiringIcon = draw("M6.5 4.5V15.5C6.5 18.2 7.4 19.5 9.25 19.5S12 18.2 12 15.5V8.5C12 5.8 12.9 4.5 14.75 4.5S17.5 5.8 17.5 8.5V15.5M3.5 4.5H9.5", [17.5, 19.5]);

// ---------- arrows
export const ArrowUp = draw("M12 21V4.5M6 10.5L12 4.5L18 10.5");
export const ArrowDown = draw("M12 3V19.5M6 13.5L12 19.5L18 13.5");
export const ArrowLeft = draw("M21 12H4.5M10.5 6L4.5 12L10.5 18");
export const ArrowRight = draw("M3 12H19.5M13.5 6L19.5 12L13.5 18");
export const ArrowLeftRight = draw("M3.5 9H19.5L14.5 4M20.5 15H4.5L9.5 20");
export const ArrowUpFromLine = draw("M12 17V4.5M7 9.5L12 4.5L17 9.5M5 20.5H19");
export const ArrowDownToLine = draw("M12 3V15.5M7 10.5L12 15.5L17 10.5M5 20.5H19");
export const ChevronLeft = draw("M14.5 5L8 12L14.5 19");
export const ChevronRight = draw("M9.5 5L16 12L9.5 19");
export const CornerLeftUp = draw("M20 19.5H9V5M4 10L9 5L14 10");
export const Undo2 = draw("M9 4L4 9L9 14M4 9H14.5C18 9 20 11.2 20 14.2S18 19.5 14.5 19.5H8");
export const Redo2 = draw("M15 4L20 9L15 14M20 9H9.5C6 9 4 11.2 4 14.2S6 19.5 9.5 19.5H16");
export const RotateCcw = draw("M4 4.5V10H9.5M4 10A8.25 8.25 0 1 1 3.9 14");
export const RotateCw = draw("M20 4.5V10H14.5M20 10A8.25 8.25 0 1 0 20.1 14");
export const RefreshCw = draw("M20 4.5V9.5H15M20 9.5A8.5 8.5 0 0 0 4.2 8.5M4 19.5V14.5H9M4 14.5A8.5 8.5 0 0 0 19.8 15.5");

// ---------- playing and stopping
export const Play = draw("M7 4.5L19 12L7 19.5Z");
export const Pause = draw("M6.5 4.5H10V19.5H6.5ZM14 4.5H17.5V19.5H14Z");
export const Square = draw("M5.5 5.5H18.5V18.5H5.5Z");
export const CircleStop = draw("M12 3.5A8.5 8.5 0 0 1 12 20.5A8.5 8.5 0 0 1 12 3.5ZM9 9H15V15H9Z");
export const Disc = draw("M12 3.5A8.5 8.5 0 0 1 12 20.5A8.5 8.5 0 0 1 12 3.5Z", [12, 12, 3.2]);
export const OctagonX = draw("M8.3 3H15.7L21 8.3V15.7L15.7 21H8.3L3 15.7V8.3ZM9 9L15 15M15 9L9 15");
export const Turtle = draw("M2.5 16H17.5M4 16C4 10.3 6.8 7.5 10.2 7.5S16.5 10.3 16.5 16M6.5 16V20M14 16V20", [20, 13, 2.2]);

// ---------- files
export const Folder = draw("M3.5 19.5V5H9.5L12 8H20.5V19.5Z");
export const FolderOpen = draw("M3.5 19.5V5H9.5L12 8H18.5V11.5M3.5 19.5L7 11.5H21.5L18 19.5Z");
export const FileCode = draw("M5.5 3H14L18.5 7.5V21H5.5ZM10.5 11L8.2 14L10.5 17M13.5 11L15.8 14L13.5 17");
export const Save = draw("M4 4H16.5L20 7.5V20H4ZM8 4V9H15V4M7.5 20V13.5H16.5V20");
export const Download = draw("M12 3V15M7 10L12 15L17 10M4 15.5V20.5H20V15.5");
export const Printer = draw("M7 8.5V3.5H17V8.5M7 17H3.5V8.5H20.5V17H17M7 14H17V20.5H7Z");
export const ExternalLink = draw("M10 5H4.5V19.5H19V14M13.5 4.5H19.5V10.5M19.5 4.5L11 13");
export const Send = draw("M20.5 3.5L3.5 10.5L10.5 13.5L13.5 20.5ZM10.5 13.5L20.5 3.5");

// ---------- looking around
export const LookIcon = draw("M12 3.5A8.5 8.5 0 0 1 12 20.5A8.5 8.5 0 0 1 12 3.5ZM12.75 5.25h1.5v1.5h-1.5zM15.75 8.25h1.5v1.5h-1.5zM12.75 11.25h1.5v1.5h-1.5zM15.75 14.25h1.5v1.5h-1.5zM12.75 17.25h1.5v1.5h-1.5z"); // half plain, half pixels
export const House = draw("M3.5 12L12 4L20.5 12M6.5 9.5V20.5H17.5V9.5", [12, 15]);
export const Grid2x2 = draw("M4 4H20V20H4ZM12 4V20M4 12H20", [16, 16]);
export const Move3d = draw("M9 12.5V4M11.5 15H20M7.3 16.7L3.5 20.5M6 7L9 4L12 7M17 12L20 15L17 18", [9, 15]);
export const Maximize = draw("M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15");
export const Radius = draw("M12 5L16.2 17.2M3 14.5A13.5 13.5 0 0 0 21 14.5", [12, 5]); // the leg swinging from its hip
export const LocateFixed = draw("M12 5.5A6.5 6.5 0 0 1 12 18.5A6.5 6.5 0 0 1 12 5.5ZM12 2V5.5M12 18.5V22M2 12H5.5M18.5 12H22", [12, 12]);

// ---------- the rest
export const Check = draw("M4.5 12.5L10 18L19.5 6");
export const X = draw("M5.5 5.5L18.5 18.5M18.5 5.5L5.5 18.5");
export const Info = draw("M12 3A9 9 0 0 1 12 21A9 9 0 0 1 12 3ZM9.5 11H12.2V16.5M9.3 16.5H15.1", [12.1, 7.6, 1.3]);
export const TriangleAlert = draw("M12 4L21 20H3ZM12 10V14.2", [12, 16.9, 1.2]);
export const Keyboard = draw("M2.5 6H21.5V18H2.5ZM8 14.5H16", [6.5, 10.2, 1.1], [10.2, 10.2, 1.1], [13.8, 10.2, 1.1], [17.5, 10.2, 1.1]);
export const Plug = draw("M9 3V8M15 3V8M6 8H18V12C18 15.5 15.8 17 12 17S6 15.5 6 12ZM12 17V21.5");
export const ChartLine = draw("M4 3V20H21M7.5 15.5L11 9L14 13L17.2 8", [18.8, 5.4]);
export const GitCompareArrows = draw("M3 19.5H7.5V5.5H21M7.5 19.5C10.5 19.5 10 11 21 11"); // two runs of one step
export const ListVideo = draw("M9 6H20.5M3.5 12H11.5M3.5 18H11.5M15 11V19L21 15Z", [5.5, 6]);
export const LoaderCircle = draw("M12 3.5A8.5 8.5 0 1 0 20.5 12");
export const Flame = draw("M12 3C13 7.5 18 9.5 18 14.5C18 18.5 15.3 21 12 21S6 18.5 6 14.5C6 12 7.3 10.5 8.5 9C9 10.5 9.8 11.3 10.8 11.5C10.3 8.5 10.8 5.5 12 3Z", [12, 16.5]);
