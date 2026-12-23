import type { ReactNode } from "react";

export type Glyph = (props: { size?: number }) => ReactNode;

const YELLOW = "#d9b13b";
const BLUE = "#1f86cf";
const VIOLET = "#7d62b3";

const glyph =
  (children: ReactNode): Glyph =>
  ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.2" strokeMiterlimit="8" aria-hidden="true">
      {children}
    </svg>
  );

const measuring = (children: ReactNode) =>
  glyph(
    <>
      <path d="M3.5 17V3.5H17" stroke={VIOLET} strokeWidth="1" />
      <path d="M1.5 5.5h2M1.5 8h2M1.5 10.5h2M1.5 13h2M1.5 15.5h2M5.5 1.5v2M8 1.5v2M10.5 1.5v2M13 1.5v2M15.5 1.5v2" stroke={VIOLET} strokeWidth="1" />
      {children}
    </>,
  );

const node = (x: number, y: number) => <rect key={`${x}-${y}`} x={x - 1.4} y={y - 1.4} width="2.8" height="2.8" fill="currentColor" stroke="none" />;

export const FolderOpen = glyph(<path d="M3.5 7V3.5h4l1.5 2h7V7M3.5 7h13v9.5h-13zM3.5 7v9.5" />);
const Save = glyph(<path d="M3.5 3.5h10.5l2.5 2.5v10.5h-13zM6.5 3.5v4h6v-4M6 16.5v-5.500h8v5.500" />);
const Extract = glyph(<><path d="M2.500 3.500h7v9h-7z" /><path d="M11.500 8.500h6v8.500h-9v-3" strokeDasharray="1.500 1.300" /><path d="M11 3.500c3 0 4.500 1 4.500 3.500M13.300 5l2.200 2.300L17.700 5" stroke={YELLOW} /></>);
const Text = glyph(<><path d="M3.500 3.500h13v13h-13z" /><path d="M7 13.500 9.500 6.300h1L13 13.500M8 11h4" strokeWidth="1.500" /></>);
const Highlight = glyph(<><path d="M9.500 3.500l3 5.500M8 10.500l5.500 6 M8 10.500l8.500-6M10.500 13l6.500 1" stroke={YELLOW} strokeWidth="1.500" /><path d="M7.500 10.500l4.500 6h-8.500z" /></>);
const Pen = glyph(<><path d="M9 3.500 6.500 11l4 3.500 7-5M6.500 11l6-1.500L17 6" stroke={BLUE} strokeWidth="1.500" /><path d="M6.300 11.500 3 17l5.800-2.600z" fill="currentColor" stroke="none" /></>);
const CLOUD = "M7.300 5a2.700 2.700 0 0 1 5.400 0 2.700 2.700 0 0 1 3.300 3.800 2.700 2.700 0 0 1-1 4.700 2.700 2.700 0 0 1-4.500 2.300A2.700 2.700 0 0 1 5.500 14 2.700 2.700 0 0 1 4 9 2.700 2.700 0 0 1 7.300 5z";
const Cloud = glyph(<path d={CLOUD} />);
const CloudPlus = glyph(<><path d="M3.500 3.500h9v5h-9z" /><path d="M12.500 6h3.500l1 5.500" /><path d="M3 15a1.400 1.400 0 0 1 2.800 0 1.400 1.400 0 0 1 2.800 0 1.400 1.400 0 0 1 2.800 0 1.400 1.400 0 0 1 2.800 0 1.400 1.400 0 0 1 2.800 0" /><path d="m14.500 10.500 2.500 1.800 1-2.800" /></>);
const Callout = glyph(<><path d="M2.500 3.500h9v5.500h-9z" /><path d="M11.500 6.200h2.700l2 4-3.200 4.300" /><path d="m11.300 17 .600-4.300 3 2.200z" fill="currentColor" stroke="none" /></>);
const Stamp = glyph(<path d="M8.700 11 8 6.600a2.300 2.300 0 1 1 4 0L11.300 11h5.200v3h-13v-3zM3.500 16.500h13" />);
const Line = glyph(<path d="M3.500 16.500l13-13" />);
const Arrow = glyph(<><path d="M3.500 16.500 13 7" /><path d="M17 3l-2 6.300L10.700 5z" fill="currentColor" stroke="none" /></>);
const Arc = glyph(<path d="M4 16.500C4 9 8.500 4 16.500 4" />);
const Polyline = glyph(<path d="M3 17l2-6 4.500 1.500-1.500-6 6 2.500L17 3" />);
const Dimension = glyph(<><path d="M4.500 6.500v7M15.500 6.500v7M2.500 10h15" /><path d="m5 10 2.500-1.500v3zM15 10l-2.500-1.500v3z" fill="currentColor" stroke="none" /></>);
const Rectangle = glyph(<path d="M3 5h14v10H3z" />);
const Ellipse = glyph(<ellipse cx="10" cy="10" rx="7" ry="5.200" />);
const Polygon = glyph(<path d="M3.500 3.500h11l-4.500 6 6.500 7h-13z" />);

const SetScale = measuring(<><path d="M8 8.500a4.300 4.300 0 1 0 6.500 0" strokeWidth="1.400" /><path d="m12 7.300 4.200-1.500-.500 4.500z" fill="currentColor" stroke="none" /></>);
const Calibrate = measuring(<path d="M6.500 6.500h11v3.500h-7M6.500 6.500V16M9.500 9.500V15M6.500 9.500h5" strokeWidth="1.500" />);
const Length = measuring(<><path d="M6 7v7M17 7v7M7 10.500h9" /><path d="m6.500 10.500 3-2v4zM16.500 10.500l-3-2v4z" fill="currentColor" stroke="none" /></>);
const Polylength = measuring(<><path d="M10 6.500h6.500v9.500h-10" /><path d="m10 6.500-3.500 5" strokeDasharray="1.500 1.200" />{node(10, 6.5)}{node(16.5, 6.5)}{node(16.5, 16)}{node(6.5, 16)}{node(6.5, 11.5)}</>);
const Area = measuring(<path d="M6.500 16.500V11l4.500-4.500h6v10z" />);
const Perimeter = measuring(<path d="M6.500 11 11 6.500h6v10H6.500" />);
const Diameter = measuring(<><circle cx="11.500" cy="11" r="5.300" /><path d="M8 11h7" /><path d="m6.800 11 3-2v4zM16.200 11l-3-2v4z" fill="currentColor" stroke="none" /></>);
const Angle = measuring(<path d="M7 5.500v11h10.500M7 10.500a6 6 0 0 1 6 6" />);
const Radius = measuring(<><circle cx="11.500" cy="11" r="5.300" /><path d="M11.500 11H15" /><path d="m17 11-3.200-2v4z" fill="currentColor" stroke="none" /></>);
const Volume = measuring(<path d="M6.500 8 11.500 6l5 2v6.500l-5 2-5-2zM6.500 8l5 2 5-2M11.500 10v6.500M6.500 14.500l5-2 5 2M11.500 6v6.500" strokeWidth="1" />);
const Count = measuring(<path d="M7.500 7v8M10 7v8M12.500 7v8M15 7v8M5.500 14l12-6" />);

const Pan = glyph(<path d="M6.500 11V5.500a1.100 1.100 0 0 1 2.200 0V4a1.100 1.100 0 0 1 2.200 0v1a1.100 1.100 0 0 1 2.200 0v1.200a1.100 1.100 0 0 1 2.200 0V12c0 3-1.500 5-4.500 5s-4-1.500-5.500-4L3.700 10.500c-.600-1 .800-1.800 1.600-.900zM8.700 5.500V9M10.900 5v4M13.100 6v3" strokeLinejoin="round" strokeWidth="1.100" />);
const Select = glyph(<path d="M6 3v12l3-2.700 2 4.700 2-.900-2-4.500h4z" />);
const SelectText = glyph(<><path d="M3 3.500h1.700L6 4.500l1.300-1H9M3 16.500h1.700l1.300-1 1.300 1H9M6 4.500v11" /><path d="m10 14.500 3-8.500h.800l3 8.500M11 11.500h4.800" strokeWidth="1.300" /></>);
const Zoom = glyph(<><circle cx="8.500" cy="8.500" r="5.300" /><path d="m12.500 12.500 4.500 4.500M6.300 6.800h4.400M8.500 5.300v3M6.300 10.500h4.400" /></>);
const First = glyph(<path d="M6.500 6v8M13.500 6v8L8.500 10z" />);
const Previous = glyph(<path d="M12.500 5.700v8.600L7 10z" />);
const Next = glyph(<path d="M7.500 5.700v8.600L13 10z" />);
const Last = glyph(<path d="M13.500 6v8M6.500 6v8l5-4z" />);
const Back = glyph(<><circle cx="10" cy="10" r="6.800" /><path d="M12 6.800v6.400L7.500 10z" /></>);
const Forward = glyph(<><circle cx="10" cy="10" r="6.800" /><path d="M8 6.800v6.400l4.500-3.200z" /></>);
const Single = glyph(<path d="M3.500 4h13v12h-13z" />);
const SplitVertical = glyph(<path d="M3.500 4h13v12h-13zM10 4v12M3.500 5.500h13" />);
const SplitHorizontal = glyph(<path d="M3.500 4h13v12h-13zM3.500 10h13M3.500 5.500h13M3.500 11.500h13" />);
const FitPage = glyph(<><path d="M4.500 3h8l3 3v11h-11zM12.500 3v3h3" /><path d="M10 7.500v7M6.500 11h7M8.900 8.700 10 7.500l1.100 1.200M8.900 13.300l1.100 1.200 1.100-1.200M7.700 9.900 6.500 11l1.200 1.100M12.300 9.900l1.200 1.100-1.200 1.100" /></>);
const FitWidth = glyph(<path d="M3.500 2.500v3M16.500 2.500v3M3.500 4h13M4.500 12V7.500h8l3 3V17M12.500 7.500v3h3M4 13v4M12.500 13v4M4 15h8.500M5.500 13.800 4.200 15l1.300 1.200M11 13.800l1.300 1.200-1.300 1.200" />);
const Dim = glyph(<><circle cx="10" cy="10" r="6.500" /><path d="M10 3.500a6.500 6.500 0 0 0 0 13z" fill="currentColor" stroke="none" /></>);

export const Files = glyph(<path d="M4.500 3h11v14h-11zM4.500 10h11M7.500 5.500v1.200h5V5.500M7.500 12.500v1.200h5v-1.200" />);
export const Thumbs = glyph(<path d="M3.500 3.500H9V9H3.500zM11 3.500h5.500V9H11zM3.500 11H9v5.500H3.500zM11 11h5.500v5.500H11z" />);
export const Chest = glyph(<path d="M3 7.500h14v8.500H3zM7 7.500v-3h6v3M3 11h5M12 11h5M8.500 10h3v2h-3z" />);
export const Bookmarks = glyph(<path d="M5.500 3h9v14L10 13.200 5.500 17z" />);
export const ListLines = glyph(<path d="M7 5h10M7 10h10M7 15h10M3 5h2M3 10h2M3 15h2" strokeWidth="1.800" />);
const cog = Array.from({ length: 64 }, (_, i) => {
  const turn = (i / 64) * Math.PI * 2;
  const reach = 6.6 + Math.cos(turn * 8) * 0.8;
  return `${(10 + Math.cos(turn) * reach).toFixed(2)} ${(10 + Math.sin(turn) * reach).toFixed(2)}`;
}).join("L");
export const Cog = glyph(<><path d={`M${cog}z`} /><circle cx="10" cy="10" r="3.800" /></>);
export const RulerFlat = glyph(<path d="M2.500 6h15v8h-15zM5 6v4M7.500 6v2.500M10 6v4M12.500 6v2.500M15 6v4" />);
export const Lens = glyph(<><circle cx="8.500" cy="8" r="5" /><path d="m12 11.500 5 5" strokeWidth="1.500" /></>);
export const PageIcon = glyph(<path d="M4.500 3h8l3 3v11h-11zM12.500 3v3h3M7.500 9h5v5h-5zM10 9v5M7.500 11.500h5" />);
export const PeakIcon = glyph(<path d="m10 5 5.500 10h-11z" />);

export const ICONS: Record<string, Glyph> = {
  "file.open": FolderOpen,
  "file.save": Save,
  "document.extract": Extract,
  "edit.find": Lens,
  "draw.text": Text,
  "draw.highlight": Highlight,
  "draw.pen": Pen,
  "draw.cloud": Cloud,
  "draw.cloudplus": CloudPlus,
  "draw.callout": Callout,
  "draw.stamp": Stamp,
  "draw.line": Line,
  "draw.arrow": Arrow,
  "draw.arc": Arc,
  "draw.polyline": Polyline,
  "draw.dimension": Dimension,
  "draw.rectangle": Rectangle,
  "draw.ellipse": Ellipse,
  "draw.polygon": Polygon,
  "measure.scale": SetScale,
  "measure.calibrate": Calibrate,
  "draw.length": Length,
  "draw.polylength": Polylength,
  "draw.area": Area,
  "draw.perimeter": Perimeter,
  "draw.diameter": Diameter,
  "draw.angle": Angle,
  "draw.radius": Radius,
  "draw.volume": Volume,
  "draw.count": Count,
  "view.pan": Pan,
  "view.select": Select,
  "view.selectText": SelectText,
  "view.zoom": Zoom,
  "view.first": First,
  "view.previous": Previous,
  "view.next": Next,
  "view.last": Last,
  "view.back": Back,
  "view.forward": Forward,
  "view.single": Single,
  "view.splitVertical": SplitVertical,
  "view.splitHorizontal": SplitHorizontal,
  "view.fitPage": FitPage,
  "view.fitWidth": FitWidth,
  "view.dim": Dim,
};
