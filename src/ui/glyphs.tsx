import type { ReactNode } from "react";

export type Glyph = (props: { size?: number }) => ReactNode;

const YELLOW = "#d0a92f";
const BLUE = "#1a83d2";
const VIOLET = "#7a55a8";
const GREEN = "#68a51f";
const RED = "#cc2f36";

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
const SHEETS = "M3.500 17H2V3h1.500M5.500 17V3h6.500l3.500 3.500V9M12 3v3.500h3.500";
const sheets = (children: ReactNode) => glyph(<><path d={SHEETS} />{children}</>);
const RotatePages = sheets(<><path d="M16.500 11.300a3.300 3.300 0 1 0 .800 3" stroke={YELLOW} strokeWidth="1.500" /><path d="M17.800 9.500v3.600h-3.600z" fill={YELLOW} stroke="none" /></>);
const Extract = sheets(<path d="M9.500 13.500H17M14 10.500l3 3-3 3" stroke={YELLOW} strokeWidth="1.500" />);
const Replace = sheets(<path d="M10 13.500h7.500M13 10.500l-3 3 3 3" stroke={YELLOW} strokeWidth="1.500" />);
const DeletePages = sheets(<path d="m13 12.500 4.500 4.500M17.500 12.500 13 17" stroke={RED} strokeWidth="1.500" />);
const NumberPages = sheets(<path d="M10 11.700h7M9.500 14.800h7M12.200 9.500l-1 7.500M15.700 9.500l-1 7.500" stroke={YELLOW} />);
const PageSetup = glyph(<><path d="M9 17H4V3h7.500L15 6.500V8M11.500 3v3.500H15" /><path d="m11 11 5.500 5.500M10 9.500a2 2 0 0 0 2.500 2.700" stroke={YELLOW} strokeWidth="2" /></>);
const PageLabels = glyph(<><path d="M2.500 3v6.500h15V3" /><path d="M10 11.500v7M6.500 15h7M7.500 12.500l5 5M12.500 12.500l-5 5" stroke={YELLOW} strokeWidth="1" /></>);
const Info = glyph(<><circle cx="10" cy="10" r="7.300" /><path d="M10.800 9 9.300 14.300" strokeWidth="1.600" /><circle cx="11.200" cy="6.200" r="1" fill="currentColor" stroke="none" /></>);
const Crop = glyph(<path d="M5.500 2.500v12h12M2.500 5.500h12v12M4 16 16 4" />);
const Header = glyph(<><path d="M4 3h8.500L16 6.500V17H4zM12.500 3v3.500H16" /><path d="M4.600 7H12M4.600 14.500h10.800" stroke={YELLOW} /></>);
const Lock = glyph(<path d="M4 9.500h12V17H4zM6.500 9.500V6.500a3.500 3.500 0 0 1 7 0v3" />);
const Compare = glyph(<><path d="M2.500 8V3h3.500l2.500 2.500V17h-6M17.500 3h-6v14h6" /><path d="m1.500 15 2.200-6 2.200 6M2.300 13h2.800M13.500 9v6h2.200a1.500 1.500 0 0 0 0-3 1.500 1.500 0 0 0 0-3zM13.500 12h2" stroke={YELLOW} /></>);
const Overlay = sheets(<path d="M9 13v3.500h8v-6h-3.500V13z" stroke={YELLOW} />);
const Script = glyph(<path d="M6 14.500V4.500A1.700 1.700 0 0 1 7.700 3h9a1.500 1.500 0 0 0-1.500 1.700V15a2 2 0 0 1-2 2H4.500A1.700 1.700 0 0 1 3 15v-.500h8.500v1a1.600 1.600 0 0 0 1.600 1.500" />);
const Ocr = glyph(<><path d="M4.500 9V2.500h7.500L15.500 6v3M12 2.500V6h3.500" /><path d="M2 12.500h3.500V17H2zM11 12.500H8V17h3M13.500 17.500v-5h3.500v2.500h-3l3 2.500" stroke={YELLOW} strokeWidth="1.300" /></>);
const Colors = glyph(<><circle cx="10" cy="7" r="3.900" /><circle cx="7" cy="12.500" r="3.900" /><circle cx="13" cy="12.500" r="3.900" /></>);
const Reduce = glyph(<path d="M2.500 3.500h15v3h-15zM2.500 11h15v3h-15zM5.500 6.500V11M13 14v3M10.500 17h5M5.500 7.500h2M5.500 9h2" />);
const Archive = glyph(<><path d="M9.500 17H4V3h7.500L15 6.500V9M11.500 3v3.500H15M6.500 9.500h4v4h-4zM8.500 11.500h2" /><path d="m12 17 2.500-6.500L17 17M13 15h3" stroke={YELLOW} strokeWidth="1.300" /></>);
const Translate = glyph(<path d="M3 3.500h3.500V8H3.500a1.200 1.200 0 0 1 0-2.500h3M10 5.500h5a2 2 0 0 1 2 2M12 3.500l-2 2 2 2M10 14.500H5a2 2 0 0 1-2-2M8 12.500l2 2-2 2M11.500 11.500h6M14.500 10v1.500M16.500 11.500c-.500 2.500-2.500 4.500-5 5.500M12.500 11.500c.500 2.500 2.500 4.500 5 5.500" />);
const Weight = "M7 6.500h6l3 9.500H4zM8 6.300a2.300 2.300 0 1 1 4 0";
const Flatten = glyph(<><path d={Weight} stroke={YELLOW} strokeWidth="1.400" /><path d="M2.500 17.500h15" /></>);
const Unflatten = glyph(<><path d="M5.500 2.500 3.500 9h3M14.500 2.500l2 6.500h-3" stroke={YELLOW} strokeWidth="1.400" /><path d="M10 15.500V9.500M7.500 12 10 9.500l2.500 2.500M3 17.500h14" /></>);
const New = glyph(<><path d="M10.500 17H4V3h7.500L15 6.500V10M11.500 3v3.500H15" /><path d="M15 11.500v6.500M11.800 14.800h6.500M12.800 12.500l4.500 4.500M17.300 12.500l-4.500 4.500" stroke={YELLOW} strokeWidth="1" /></>);
const Print = glyph(<path d="M6 7V3h8v4M5.500 14H2.500V7h15v7h-3M5.500 11.500h9V17h-9zM14.500 9h1" />);
const Email = glyph(<path d="M2.500 5h15v10.500h-15zM2.500 5 10 11l7.500-6" />);
const Notebook = glyph(<path d="M5 3h11.500v14H5zM8 3v14M3 5.500h3M3 8.500h3M3 11.500h3M3 14.500h3" />);
const RotateLeft = glyph(<><path d="M10.500 3.500h7v10h-7z" /><path d="M8.500 10.500v6.500h-6v-6.500z" strokeDasharray="1.300 1.200" /><path d="M8.500 4C6 4 4.500 5 4.500 7.500M2.500 5.800l2 2.200 2-2.200" stroke={YELLOW} strokeWidth="1.300" /></>);
const RotateRight = glyph(<><path d="M2.500 3.500h7v10h-7z" /><path d="M11.500 10.500v6.500h6v-6.500z" strokeDasharray="1.300 1.200" /><path d="M11.500 4c2.500 0 4 1 4 3.500M13.500 5.800l2 2.200 2-2.200" stroke={YELLOW} strokeWidth="1.300" /></>);
const Link = glyph(<path d="M8.500 11.500a3 3 0 0 0 4.300 0l3.400-3.400a3 3 0 0 0-4.300-4.300l-1.600 1.600M11.500 8.500a3 3 0 0 0-4.300 0l-3.400 3.400a3 3 0 0 0 4.300 4.300l1.600-1.600" stroke={GREEN} strokeWidth="1.700" />);
const Clip = glyph(<path d="M13.500 6v7.500a3.500 3.500 0 0 1-7 0V5a2.300 2.300 0 0 1 4.600 0v8a1.100 1.100 0 0 1-2.200 0V6.500" strokeWidth="1.300" />);
const Image = glyph(<><path d="M2.500 4h15v12h-15zM2.500 13.500 6.500 9l3 3.500 4-5 4 5" /><path d="M7 5.500v2M6 6.500h2" strokeWidth="1" /></>);
const Snapshot = glyph(<><path d="M5 5h12.500v12H5z" strokeDasharray="2 1.700" /><path d="M5 2v6M2 5h6" /></>);
const Typewriter = glyph(<><circle cx="10" cy="10" r="7.300" /><path d="M6.700 13.700 9.600 6h.800l2.900 7.700M7.800 11h4.400M5.800 13.700h2M12.200 13.700h2" strokeWidth="1.300" /></>);
const Note = glyph(<path d="M3 3h14v9l-5 5H3zM17 12h-5v5M5.500 6.500h9M5.500 9h9M5.500 11.500h4.500" />);
const Eraser = glyph(<><path d="m6 11 6-6.500a2 2 0 0 1 2.800 0l1.400 1.300a2 2 0 0 1 0 2.800l-6 6.400a2 2 0 0 1-2.800 0L6 13.700a2 2 0 0 1 0-2.700zM8.700 8l4.300 4" /><path d="M1.500 17h6" stroke={RED} /></>);
const Flag = glyph(<><path d="M9 15 3 10l5-5.500h9V9" /><path d="M11 16.500a1.800 1.800 0 0 1 0-2.500l2.500-2.500a1.800 1.800 0 0 1 2.600 2.600l-2.500 2.500a1.800 1.800 0 0 1-2.600-.100zM12.500 15l2-2" stroke={GREEN} strokeWidth="1.300" /></>);
const Reuse = glyph(<><path d="M5 11.500 9.500 4.500 14 9" strokeWidth="1.400" /><path d="m2.500 16.500 1.500-5 3 3z" fill="currentColor" stroke="none" /><path d="M16.500 12a3.500 3.500 0 1 0 1 2.500" stroke={BLUE} strokeWidth="1.600" /><path d="M18.300 9.500v4h-4z" fill={BLUE} stroke="none" /></>);
const Undo = glyph(<path d="M7 3.500 3 7.500l4 4M3.500 7.500H12a4.500 4.500 0 0 1 0 9H7" />);
const Redo = glyph(<path d="m13 3.500 4 4-4 4M16.500 7.500H8a4.500 4.500 0 0 0 0 9h5" />);
const Cut = glyph(<><circle cx="5.500" cy="14.500" r="2.300" /><circle cx="14.500" cy="14.500" r="2.300" /><path d="M7 12.700 13.500 3M13 12.700 6.500 3" /></>);
const Copy = glyph(<path d="M7 7h9.500v10H7zM4 13.500H3.500V3H13v1.500" />);
const Paste = glyph(<path d="M7 4.500H4V17h12V4.500h-3M7 3h6v3H7zM7 9.500h6M7 12.500h6" />);
const Trash = glyph(<path d="M4 5.500h12M5.500 5.500 6.500 17h7l1-11.500M8 5.500V3h4v2.500M8.500 8v6M11.500 8v6" />);
const ToFront = glyph(<><path d="M7.500 7.500h9v9h-9z" fill="currentColor" stroke="none" /><path d="M5.500 12.500h-2v-9h9v2" /></>);
const ToBack = glyph(<><path d="M12.500 5.500h-9v-2h9z" fill="none" stroke="none" /><path d="M3.500 3.500h9v9h-9zM14.500 7.500h2v9h-9v-2" /></>);
const ZoomIn = glyph(<><circle cx="8.500" cy="8.500" r="5.300" /><path d="m12.500 12.500 4.500 4.500M6 8.500h5M8.500 6v5" /></>);
const ZoomOut = glyph(<><circle cx="8.500" cy="8.500" r="5.300" /><path d="m12.500 12.500 4.500 4.500M6 8.500h5" /></>);
const InsertPage = sheets(<path d="M9.500 13.500h7M13 10v7" stroke={YELLOW} strokeWidth="1.500" />);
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

const ReuseMeasure = measuring(<><path d="M8 8.500a4.300 4.300 0 1 0 6.500 0" strokeWidth="1.400" /><path d="m12 7.300 4.200-1.500-.500 4.500z" fill="currentColor" stroke="none" /></>);
const SetScale = measuring(<path d="M6.500 7h11v3.500H6.500zM6.500 6v10.500M9.500 10.500v4.500M6.500 10.500h4" strokeWidth="1.500" />);
const RadiusThree = measuring(<path d="M11.500 11V5.700a5.300 5.300 0 1 1-5 5.300z" />);
const PolygonCutout = measuring(<><path d="M6.500 16.500V11l4.500-4.500h6v10z" /><path d="M11.500 16v-4H16.500" strokeDasharray="1.200 1.100" /></>);
const EllipseCutout = measuring(<><path d="M6.500 16.500V11l4.500-4.500h6v10z" /><path d="M11 16c0-3 2-4.800 5.500-4.800" strokeDasharray="1.200 1.100" /></>);
const DynamicFill = measuring(<path d="M6.500 5.500v11h10.500v-11M6.500 11.500c1-1 1.700-1 2.600 0s1.700 1 2.600 0 1.700-1 2.600 0 1.700 1 2.700 0" />);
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

export const SearchPages = glyph(<><path d="M9 17H4V3h7.500L15 6.500V8M11.500 3v3.500H15" /><circle cx="12" cy="11.500" r="3" stroke={BLUE} strokeWidth="1.400" /><path d="m14.200 13.700 3.300 3.300" stroke={BLUE} strokeWidth="1.600" /></>);
export const SearchPictures = glyph(<><path d="M9.500 16h-7V4h15v5M2.500 13.500l4-4.500 2 2.500M6 5.500v2M5 6.500h2" /><circle cx="12.500" cy="11.500" r="3" stroke={BLUE} strokeWidth="1.400" /><path d="m14.700 13.700 3 3" stroke={BLUE} strokeWidth="1.600" /></>);
export const EyeOff = glyph(<><path d="M2 10.500c2.200-3.500 5-5 8-5s5.800 1.500 8 5c-2.200 3.500-5 5-8 5s-5.800-1.500-8-5z" /><circle cx="10" cy="10.500" r="2.300" /><path d="M3.500 17.500 16.500 3" /></>);
export const Funnel = glyph(<path d="M3 3.500h14L11.500 10v5l-3 2v-7z" />);
export const Sliders = glyph(<path d="M2.500 5H11M15 5h2.500M2.500 10H5M9 10h8.500M2.500 15H11M15 15h2.500M11 5a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM5 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM11 15a2 2 0 1 0 4 0 2 2 0 0 0-4 0z" />);
export const Share = glyph(<path d="M7 8H4.500v9h11V8H13M10 12.500V3M7 5.700 10 2.700l3 3" />);
export const Chevron = glyph(<path d="m4.500 7 5.500 5.500L15.500 7" strokeWidth="1.500" />);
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
  "file.new": New,
  "file.print": Print,
  "file.email": Email,
  "file.notebook": Notebook,
  "document.properties": Info,
  "document.setup": PageSetup,
  "document.rotate": RotatePages,
  "document.insertBlank": InsertPage,
  "document.insertPages": InsertPage,
  "document.extract": Extract,
  "document.replace": Replace,
  "document.delete": DeletePages,
  "document.crop": Crop,
  "document.number": NumberPages,
  "document.labels": PageLabels,
  "document.headers": Header,
  "document.security": Lock,
  "document.compare": Compare,
  "document.overlay": Overlay,
  "document.ocr": Ocr,
  "document.script": Script,
  "document.translate": Translate,
  "document.colors": Colors,
  "document.reduce": Reduce,
  "document.archive": Archive,
  "document.flatten": Flatten,
  "document.unflatten": Unflatten,
  "document.rotateLeft": RotateLeft,
  "document.rotateRight": RotateRight,
  "tools.link": Link,
  "draw.link": Link,
  "draw.image": Image,
  "document.cutPages": Cut,
  "document.copyPages": Copy,
  "document.pastePages": Paste,
  "tools.attach": Clip,
  "tools.image": Image,
  "tools.snapshot": Snapshot,
  "tools.typewriter": Typewriter,
  "tools.note": Note,
  "tools.eraser": Eraser,
  "tools.flag": Flag,
  "tools.reuse": Reuse,
  "edit.undo": Undo,
  "edit.redo": Redo,
  "edit.cut": Cut,
  "edit.copy": Copy,
  "edit.paste": Paste,
  "edit.delete": Trash,
  "order.front": ToFront,
  "order.back": ToBack,
  "view.zoomIn": ZoomIn,
  "view.zoomOut": ZoomOut,
  "tools.stamps": Stamp,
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
  "measure.reuse": ReuseMeasure,
  "measure.radius3": RadiusThree,
  "measure.polygonCutout": PolygonCutout,
  "measure.ellipseCutout": EllipseCutout,
  "measure.fill": DynamicFill,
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
