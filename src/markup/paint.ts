import type { Camera } from "../engine/camera";
import { boundsOf, distance, grow, inRect, middleOf, pointInPolygon, rectOf, spin, type PagePoint, type Rect } from "../engine/geometry";
import type { SheetScale } from "../engine/scale";
import { cssFont, graphicsOf, type Segment } from "./graphics";
import { cutoutAt } from "./cutouts";
import { hatchInView } from "./hatches";
import { circleOf } from "./measure";
import { pictureOf } from "./pictures";
import { CLOSED, MEASURES, WHOLE, type Markup } from "./types";

const BLURS = 3;
const paths = new WeakMap<Segment[], Path2D>();

function pathOf(d: Segment[]): Path2D {
  const known = paths.get(d);
  if (known) return known;
  const path = tracedFrom(d);
  paths.set(d, path);
  return path;
}

function tracedFrom(d: Segment[]): Path2D {
  const path = new Path2D();
  for (const [command, v] of d) {
    if (command === "M") path.moveTo(v[0]!, v[1]!);
    else if (command === "L") path.lineTo(v[0]!, v[1]!);
    else if (command === "C") path.bezierCurveTo(v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!);
    else path.closePath();
  }
  return path;
}

export function enterPage(ctx: CanvasRenderingContext2D, camera: Camera, dpr: number) {
  ctx.setTransform(camera.zoom * dpr, 0, 0, camera.zoom * dpr, camera.x * dpr, camera.y * dpr);
}

export function paintMarkup(ctx: CanvasRenderingContext2D, markup: Markup, scale: SheetScale | null, zoom: number, visible?: Rect) {
  const { ops, bounds } = graphicsOf(markup, scale);
  if (visible && (bounds.x > visible.x + visible.width || bounds.y > visible.y + visible.height || bounds.x + bounds.width < visible.x || bounds.y + bounds.height < visible.y)) return;
  for (const op of ops) {
    ctx.save();
    if (op.op === "path") {
      if (op.tint && op.clip && op.dash[1]! * zoom < BLURS) {
        ctx.globalAlpha = op.strokeAlpha * op.tint;
        ctx.fillStyle = op.stroke!;
        ctx.fill(pathOf(op.clip), "evenodd");
        ctx.restore();
        continue;
      }
      const path = op.clip && visible ? tracedFrom(hatchInView(op.d, op.dash, grow(visible, op.width))) : pathOf(op.d);
      if (op.clip) ctx.clip(pathOf(op.clip), "evenodd");
      if (op.multiply) ctx.globalCompositeOperation = "multiply";
      if (op.fill) {
        ctx.globalAlpha = op.fillAlpha;
        ctx.fillStyle = op.fill;
        ctx.fill(path, "evenodd");
      }
      if (op.stroke) {
        const thinnest = 0.75 / zoom;
        ctx.globalAlpha = op.strokeAlpha * (op.clip ? Math.min(1, op.width / thinnest) : 1);
        ctx.strokeStyle = op.stroke;
        ctx.lineWidth = Math.max(op.width, thinnest);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.setLineDash(op.dash);
        ctx.stroke(path);
      }
    } else if (op.op === "image") {
      const picture = pictureOf(op.picture);
      const [width, height] = op.turns % 2 ? [op.height, op.width] : [op.width, op.height];
      ctx.translate(op.x + op.width / 2, op.y + op.height / 2);
      ctx.rotate((op.angle ?? 0) + (op.turns * Math.PI) / 2);
      ctx.globalAlpha = op.alpha;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#d9d9d9";
      if (picture) ctx.drawImage(picture.bitmap, -width / 2, -height / 2, width, height);
      else ctx.fillRect(-width / 2, -height / 2, width, height);
    } else if (op.size * zoom > 2) {
      ctx.translate(op.x, op.y);
      ctx.rotate(op.angle);
      ctx.globalAlpha = op.alpha;
      ctx.fillStyle = op.color;
      ctx.font = cssFont(op.font, op.size);
      ctx.fillText(op.text, 0, 0);
    }
    ctx.restore();
  }
}

let probe: CanvasRenderingContext2D | null = null;

export function hits(markup: Markup, point: PagePoint, scale: SheetScale | null, reach: number): boolean {
  const { ops, bounds } = graphicsOf(markup, scale);
  if (!inRect(grow(bounds, reach), point)) return false;
  if (WHOLE.has(markup.kind)) {
    const box = rectOf(markup.points[0]!, markup.points[1]!);
    return !markup.turned || inRect(grow(box, reach), spin(point, middleOf(box), -markup.turned));
  }
  if (cutoutAt(markup, point) >= 0) return true;
  probe ??= document.createElement("canvas").getContext("2d");
  if (!probe) return false;
  for (const op of ops) {
    if (op.op === "image") continue;
    if (op.op === "text") {
      if (Math.hypot(point.x - op.x, point.y - op.y) < op.size) return true;
      continue;
    }
    if (op.clip) {
      if (probe.isPointInPath(pathOf(op.clip), point.x, point.y, "evenodd")) return true;
      continue;
    }
    const path = pathOf(op.d);
    if (op.fill && probe.isPointInPath(path, point.x, point.y, "evenodd")) return true;
    probe.lineWidth = op.width + reach * 2;
    if (probe.isPointInStroke(path, point.x, point.y)) return true;
  }
  return false;
}

export function topmost(markups: Markup[], page: number, point: PagePoint, scale: SheetScale | null, reach: number): Markup | null {
  for (let i = markups.length - 1; i >= 0; i--) {
    const markup = markups[i]!;
    if (markup.page === page && hits(markup, point, scale, reach)) return markup;
  }
  return null;
}

export function surrounds(markup: Markup, point: PagePoint): boolean {
  if (!MEASURES.has(markup.kind)) return false;
  if (CLOSED.has(markup.kind)) return pointInPolygon(point, markup.points);
  const circle = circleOf(markup);
  return !!circle && distance(circle.center, point) <= circle.radius;
}

const sizeOf = (markup: Markup) => {
  const box = circleOf(markup) ? { width: circleOf(markup)!.radius * 2, height: circleOf(markup)!.radius * 2 } : boundsOf(markup.points);
  return box.width * box.height;
};

export function innermost(markups: Markup[], page: number, point: PagePoint): Markup | null {
  const around = markups.filter((markup) => markup.page === page && surrounds(markup, point));
  return around.reduce<Markup | null>((best, markup) => (best && sizeOf(best) < sizeOf(markup) ? best : markup), null);
}
