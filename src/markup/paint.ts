import type { Camera } from "../engine/camera";
import { grow, inRect, type PagePoint, type Rect } from "../engine/geometry";
import { cssFont, graphicsOf, type PathOp } from "./graphics";
import { cutoutAt } from "./cutouts";
import { pictureOf } from "./pictures";
import { WHOLE, type Markup } from "./types";

const paths = new WeakMap<PathOp, Path2D>();

function pathOf(op: PathOp): Path2D {
  let path = paths.get(op);
  if (path) return path;
  path = new Path2D();
  for (const [command, v] of op.d) {
    if (command === "M") path.moveTo(v[0]!, v[1]!);
    else if (command === "L") path.lineTo(v[0]!, v[1]!);
    else if (command === "C") path.bezierCurveTo(v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!);
    else path.closePath();
  }
  paths.set(op, path);
  return path;
}

export function enterPage(ctx: CanvasRenderingContext2D, camera: Camera, dpr: number) {
  ctx.setTransform(camera.zoom * dpr, 0, 0, camera.zoom * dpr, camera.x * dpr, camera.y * dpr);
}

export function paintMarkup(ctx: CanvasRenderingContext2D, markup: Markup, feetPerPoint: number | null, zoom: number, visible?: Rect) {
  const { ops, bounds } = graphicsOf(markup, feetPerPoint);
  if (visible && (bounds.x > visible.x + visible.width || bounds.y > visible.y + visible.height || bounds.x + bounds.width < visible.x || bounds.y + bounds.height < visible.y)) return;
  for (const op of ops) {
    ctx.save();
    if (op.op === "path") {
      const path = pathOf(op);
      if (op.multiply) ctx.globalCompositeOperation = "multiply";
      if (op.fill) {
        ctx.globalAlpha = op.fillAlpha;
        ctx.fillStyle = op.fill;
        ctx.fill(path, "evenodd");
      }
      if (op.stroke) {
        ctx.globalAlpha = op.strokeAlpha;
        ctx.strokeStyle = op.stroke;
        ctx.lineWidth = Math.max(op.width, 0.75 / zoom);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.setLineDash(op.dash);
        ctx.stroke(path);
      }
    } else if (op.op === "image") {
      const picture = pictureOf(op.picture);
      const [width, height] = op.turns % 2 ? [op.height, op.width] : [op.width, op.height];
      ctx.translate(op.x + op.width / 2, op.y + op.height / 2);
      ctx.rotate((op.turns * Math.PI) / 2);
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

export function hits(markup: Markup, point: PagePoint, feetPerPoint: number | null, reach: number): boolean {
  const { ops, bounds } = graphicsOf(markup, feetPerPoint);
  if (!inRect(grow(bounds, reach), point)) return false;
  if (WHOLE.has(markup.kind) || cutoutAt(markup, point) >= 0) return true;
  probe ??= document.createElement("canvas").getContext("2d");
  if (!probe) return false;
  for (const op of ops) {
    if (op.op === "image") continue;
    if (op.op === "text") {
      if (Math.hypot(point.x - op.x, point.y - op.y) < op.size) return true;
      continue;
    }
    const path = pathOf(op);
    if (op.fill && probe.isPointInPath(path, point.x, point.y, "evenodd")) return true;
    probe.lineWidth = op.width + reach * 2;
    if (probe.isPointInStroke(path, point.x, point.y)) return true;
  }
  return false;
}

export function topmost(markups: Markup[], page: number, point: PagePoint, feetPerPoint: number | null, reach: number): Markup | null {
  for (let i = markups.length - 1; i >= 0; i--) {
    const markup = markups[i]!;
    if (markup.page === page && hits(markup, point, feetPerPoint, reach)) return markup;
  }
  return null;
}
