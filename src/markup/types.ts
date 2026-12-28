import type { PagePoint } from "../engine/geometry";

export type MarkupKind =
  | "text" | "callout" | "pen" | "highlight" | "texthighlight" | "stamp" | "image" | "link"
  | "line" | "arrow" | "arc" | "polyline" | "dimension" | "rectangle" | "ellipse" | "polygon" | "cloud" | "cloudplus"
  | "length" | "polylength" | "area" | "perimeter" | "diameter" | "radius" | "angle" | "count" | "volume";

export type FontName = "Helvetica" | "Times" | "Courier";
export type LineStyle = "solid" | "dashed" | "dotted" | "dashdot";
export type Ending = "none" | "arrow" | "open" | "dot";
export type Align = "left" | "center" | "right";
export const HATCHES = ["Brick", "Diagonal Brick", "Horizontal", "Vertical", "Diagonal Down", "Diagonal Up", "Grid", "Weave", "10% Dots", "20% Dots", "30% Dots"] as const;
export type Hatch = (typeof HATCHES)[number];
export const CAPTIONS = ["Label", "Length", "Area", "Perimeter", "Depth", "Volume"] as const;
export type Caption = (typeof CAPTIONS)[number];

export type MarkupStyle = {
  color: string;
  opacity: number;
  lineWidth: number;
  lineStyle: LineStyle;
  fill: string | null;
  fillOpacity: number;
  font: FontName;
  fontSize: number;
  textColor: string;
  bold: boolean;
  italic: boolean;
  align: Align;
  start?: Ending;
  end?: Ending;
  highlight?: boolean;
  caption?: boolean;
  segments?: boolean;
  segmentsFlat?: boolean;
  captions?: Caption[];
  centroid?: boolean;
  hatch?: Hatch | null;
  hatchColor?: string;
  hatchScale?: number;
  underline?: boolean;
  strike?: boolean;
  script?: "super" | "sub" | null;
};

export const STATUSES = ["None", "Accepted", "Rejected", "Cancelled", "Completed"] as const;
export type Status = (typeof STATUSES)[number];

export type Cutout = { round: boolean; points: PagePoint[] };
export type LinkTarget = { url: string | null; page: number | null };

export type Reply = { id: string; author: string; text: string; created: string; modified: string; source: number | null };

export type Markup = {
  id: string;
  page: number;
  kind: MarkupKind;
  points: PagePoint[];
  breaks: number[];
  text: string;
  subject: string;
  label?: string;
  comment: string;
  status: Status;
  author: string;
  created: string;
  modified: string;
  locked: boolean;
  depth: number;
  cutouts?: Cutout[];
  picture?: string;
  turns?: number;
  turned?: number;
  captionTurned?: number;
  replies?: Reply[];
  target?: LinkTarget;
  style: MarkupStyle;
  source: number | null;
  native: boolean;
};

export const LABELS: Record<MarkupKind, string> = {
  text: "Text Box",
  callout: "Callout",
  pen: "Pen",
  highlight: "Highlight",
  texthighlight: "Text Highlight",
  stamp: "Stamp",
  image: "Image",
  link: "Hyperlink",
  line: "Line",
  arrow: "Arrow",
  arc: "Arc",
  polyline: "Polyline",
  dimension: "Dimension",
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  polygon: "Polygon",
  cloud: "Cloud",
  cloudplus: "Cloud+",
  length: "Length Measurement",
  polylength: "Polylength Measurement",
  area: "Area Measurement",
  perimeter: "Perimeter Measurement",
  diameter: "Diameter Measurement",
  radius: "Radius Measurement",
  angle: "Angle Measurement",
  count: "Count Measurement",
  volume: "Volume Measurement",
};

const set = (...kinds: MarkupKind[]): ReadonlySet<MarkupKind> => new Set(kinds);

export const MEASURES = set("length", "polylength", "area", "perimeter", "diameter", "radius", "angle", "count", "volume");
export const NEEDS_SCALE = set("length", "polylength", "area", "perimeter", "diameter", "radius", "volume");
export const BOXES = set("rectangle", "ellipse", "cloud", "text", "stamp", "image", "link");
export const WHOLE = set("stamp", "text", "image", "link");
export const CUTTABLE = set("area", "volume");
export const VERTEX_DRAWN = set("polyline", "polygon", "polylength", "area", "perimeter", "volume");
export const CLOSED = set("polygon", "area", "perimeter", "volume");
export const FREEHAND = set("pen", "highlight");
export const TEXTUAL = set("text", "callout", "cloudplus", "stamp", "dimension");
export const FILLABLE = set("rectangle", "ellipse", "cloud", "cloudplus", "text", "callout", "polygon", "area", "volume", "stamp");
export const HATCHED = set("rectangle", "ellipse", "cloud", "polygon", "area", "volume");
export const SPUN = set("rectangle", "ellipse", "cloud", "text", "stamp", "image");
export const ENDED = set("line", "arrow", "polyline");
export const SEGMENTED = set("polylength", "area", "perimeter", "volume");
export const TURNS = set("polyline", "polygon", "polylength", "area", "perimeter", "volume", "pen", "highlight");
export const SNAPS = set("line", "arrow", "arc", "polyline", "dimension", "rectangle", "ellipse", "polygon", ...MEASURES);

export const RED = "#ff0000";
const base: MarkupStyle = {
  color: RED,
  opacity: 1,
  lineWidth: 1,
  lineStyle: "solid",
  fill: null,
  fillOpacity: 1,
  font: "Helvetica",
  fontSize: 12,
  textColor: RED,
  bold: false,
  italic: false,
  align: "left",
};

const overrides: Partial<Record<MarkupKind, Partial<MarkupStyle>>> = {
  highlight: { color: "#ffff00", lineWidth: 12 },
  texthighlight: { color: "#ffff00", lineWidth: 0 },
  pen: { lineWidth: 2 },
  arrow: { end: "arrow" },
  cloud: { lineWidth: 2 },
  cloudplus: { lineWidth: 2 },
  stamp: { lineWidth: 2, fontSize: 24, bold: true, align: "center" },
  image: { lineWidth: 0 },
  link: { color: "#0070c0", lineWidth: 0 },
  volume: { fill: "#0070c0", fillOpacity: 0.25, color: "#0070c0", textColor: "#0070c0" },
  count: { color: "#00a651", textColor: "#00a651" },
};

const defaults = new Map<MarkupKind, MarkupStyle>();
export function defaultStyle(kind: MarkupKind): MarkupStyle {
  const known = defaults.get(kind) ?? { ...base, ...overrides[kind] };
  defaults.set(kind, known);
  return known;
}

export function createMarkup(kind: MarkupKind, page: number, points: PagePoint[], style: MarkupStyle, author: string): Markup {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    page,
    kind,
    points,
    breaks: [],
    text: "",
    subject: LABELS[kind],
    comment: "",
    status: "None",
    author,
    created: now,
    modified: now,
    locked: false,
    depth: 1,
    style,
    source: null,
    native: false,
  };
}
