import type { PagePoint, Rect } from "../engine/geometry";
import { inRect, middleOf, rectOf, spin } from "../engine/geometry";
import { handlesOf, turnsFreely } from "../markup/edit";
import { graphicsOf } from "../markup/graphics";
import { paintMarkup } from "../markup/paint";
import { frameOf } from "../markup/measure";
import { createMarkup, SPUN, TURNS, type Markup } from "../markup/types";
import { activeDoc, get, scaleOf, styleFor, type Doc } from "../state/store";
import { draftPoints, linkAt, pictureBox, stampBox, STAMPS, type Input } from "../state/tools";

const ACCENT = "#0a84d8";
const SNAP = "#00c853";
const HIT = "#ffd40066";
const HIT_ACTIVE = "#ff8c00aa";
const SELECTED_TEXT = "#0a84d84d";
const LASSO = { inside: ["#0a84d8", "#0a84d822"], touching: ["#2ea043", "#2ea04322"] } as const;
const HANDLE = 7;
const OUTLINE = "#4aa3dc";
const GRIP = "#1b6fae";
const VERTEX = "#c7a531";
const INK = "#26343f";
const PAD = 9;

type Scene = { doc: Doc; page: number; pane: number; zoom: number; visible: Rect; hover: Input | null; toScreen: (p: PagePoint) => PagePoint; dpr: number };

const lastDrafts = new Map<string, { signature: string; markup: Markup }>();

function draftMarkup(input: Input): Markup | null {
  const s = get();
  const { draft, tool } = s;
  const preset = tool.kind === "draw" ? tool.preset : undefined;
  if (tool.kind === "draw" && tool.markup === "stamp" && !draft) {
    const style = preset?.style ?? styleFor(s, "stamp");
    const text = preset?.text ?? STAMPS[0]!;
    return { ...createMarkup("stamp", input.page, stampBox({ text, style }, input.raw), style, ""), text };
  }
  if (tool.kind === "draw" && tool.picture && !draft) {
    const size = activeDoc(s)?.pages[input.page - 1];
    return size ? { ...createMarkup("image", input.page, pictureBox(tool.picture, size, input.raw), styleFor(s, "image"), ""), picture: tool.picture } : null;
  }
  if (!draft || draft.kind === "calibrate" || draft.page !== input.page) return null;
  const points = draftPoints(draft, input);
  if (points.length < 2 && draft.kind !== "count") return null;
  const signature = JSON.stringify([draft.kind, points.length, points.at(-1), points[1]]);
  const known = lastDrafts.get("draft");
  if (known?.signature === signature) return known.markup;
  const markup = { ...createMarkup(draft.kind, input.page, points, preset?.style ?? styleFor(s, draft.kind), ""), ...(tool.kind === "draw" && tool.picture ? { picture: tool.picture } : {}) };
  lastDrafts.set("draft", { signature, markup });
  return markup;
}

export function drawScene(ctx: CanvasRenderingContext2D, { doc, page, pane, zoom, visible, hover, toScreen, dpr }: Scene) {
  const s = get();
  const own = s.focused === pane;
  const scale = scaleOf(doc, page);
  const previews = own && s.preview ? new Map(s.preview.map((markup) => [markup.id, markup])) : null;
  const chosen = own && s.selection.length ? new Set(s.selection) : null;

  if (own && s.hits.length) {
    s.hits.forEach((hit, i) => {
      if (hit.page !== page) return;
      ctx.fillStyle = i === s.activeHit ? HIT_ACTIVE : HIT;
      for (const r of hit.rects) ctx.fillRect(r.x - 1, r.y - 1, r.width + 2, r.height + 2);
    });
  }

  const outlined: Markup[] = [];
  for (const markup of s.markupsHidden ? [] : doc.present.markups) {
    if (markup.page !== page) continue;
    const moved = previews?.get(markup.id);
    if (moved) paintMarkup(ctx, moved, scale, zoom, visible);
    else if (!markup.native || markup.kind === "link") {
      const editing = own && s.editing === markup.id;
      paintMarkup(ctx, editing && markup.kind !== "dimension" ? { ...markup, text: "" } : markup, scale, zoom, visible);
    }
    if (chosen?.has(markup.id)) outlined.push(moved ?? markup);
  }

  if (own && s.textRects?.page === page) {
    const highlighting = s.tool.kind === "draw";
    ctx.save();
    if (highlighting) ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = highlighting ? styleFor(s, "highlight").color : SELECTED_TEXT;
    for (const r of s.textRects.rects) ctx.fillRect(r.x, r.y, r.width, r.height);
    ctx.restore();
  }

  if (own && hover) {
    const draft = draftMarkup(hover);
    if (draft) {
      ctx.save();
      if (draft.kind === "stamp" || (draft.kind === "image" && !s.draft)) ctx.globalAlpha = 0.6;
      paintMarkup(ctx, draft, scale, zoom);
      ctx.restore();
    }
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineWidth = 1;
  ctx.strokeStyle = ACCENT;
  const only = outlined.length === 1;
  for (const markup of outlined) {
    const { bounds } = graphicsOf(markup, scale);
    const a = toScreen(bounds);
    ctx.strokeStyle = OUTLINE;
    ctx.setLineDash([3, 2]);
    if (TURNS.has(markup.kind) || (markup.turned && SPUN.has(markup.kind))) {
      const frame = frameOf(markup);
      const box = rectOf(toScreen(frame), toScreen({ x: frame.x + frame.width, y: frame.y + frame.height }));
      const corners = [[-PAD, -PAD], [box.width + PAD, -PAD], [box.width + PAD, box.height + PAD], [-PAD, box.height + PAD]] as const;
      ctx.beginPath();
      for (const [x, y] of corners) {
        const corner = spin({ x: box.x + x, y: box.y + y }, middleOf(box), markup.turned ?? 0);
        ctx.lineTo(corner.x, corner.y);
      }
      ctx.closePath();
      ctx.stroke();
    } else ctx.strokeRect(Math.round(a.x - PAD) + 0.5, Math.round(a.y - PAD) + 0.5, Math.round(bounds.width * zoom + PAD * 2), Math.round(bounds.height * zoom + PAD * 2));
    ctx.setLineDash([]);
    if (!only || s.editing || (s.tool.kind !== "pan" && s.tool.kind !== "select")) continue;
    for (const handle of handlesOf(markup)) {
      const spot = toScreen(handle.at);
      const at = { x: spot.x + (handle.out?.x ?? 0), y: spot.y + (handle.out?.y ?? 0) };
      const turns = turnsFreely(handle.id);
      if (turns) {
        ctx.strokeStyle = OUTLINE;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(spot.x, spot.y);
        ctx.lineTo(at.x, at.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const round = turns || handle.id === "offset" || /^[pc]:/.test(handle.id);
      ctx.fillStyle = round && !turns ? VERTEX : GRIP;
      ctx.strokeStyle = INK;
      ctx.beginPath();
      if (round) ctx.arc(at.x, at.y, HANDLE / 2, 0, Math.PI * 2);
      else ctx.rect(at.x - HANDLE / 2, at.y - HANDLE / 2, HANDLE, HANDLE);
      ctx.fill();
      ctx.stroke();
    }
  }
  if (!own) return;

  if (s.draft?.kind === "calibrate" && hover && s.draft.page === page) {
    const [from, to] = draftPoints(s.draft, hover).map(toScreen) as [PagePoint, PagePoint];
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ff8f00";
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  if (s.lasso?.page === page) {
    const [a, b] = [toScreen(s.lasso.a), toScreen(s.lasso.b)];
    const box = rectOf(a, b);
    const [stroke, fill] = s.lasso.b.x < s.lasso.a.x ? LASSO.touching : LASSO.inside;
    ctx.lineWidth = 1;
    ctx.strokeStyle = stroke;
    ctx.fillStyle = fill;
    ctx.fillRect(box.x, box.y, box.width, box.height);
    ctx.strokeRect(box.x, box.y, box.width, box.height);
  }
  if (s.snapped) {
    const p = toScreen(s.snapped.point);
    ctx.strokeStyle = SNAP;
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (s.snapped.kind === "endpoint") ctx.rect(p.x - 6, p.y - 6, 12, 12);
    else if (s.snapped.kind === "midpoint") {
      ctx.moveTo(p.x, p.y - 7);
      ctx.lineTo(p.x + 7, p.y + 5);
      ctx.lineTo(p.x - 7, p.y + 5);
      ctx.closePath();
    } else if (s.snapped.kind === "intersection") {
      ctx.moveTo(p.x - 6, p.y - 6);
      ctx.lineTo(p.x + 6, p.y + 6);
      ctx.moveTo(p.x + 6, p.y - 6);
      ctx.lineTo(p.x - 6, p.y + 6);
    } else ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    ctx.stroke();
  }
  if ((s.tool.kind === "draw" && s.tool.markup === "link") || s.draft?.kind === "link") {
    const boxes = s.markupsHidden ? [] : doc.present.markups.filter((markup) => markup.kind === "link" && markup.page === page).map((markup) => markup.points);
    if (s.draft?.kind === "link" && s.draft.page === page && hover) boxes.push(draftPoints(s.draft, hover));
    ctx.strokeStyle = ACCENT;
    ctx.fillStyle = "#0a84d826";
    ctx.lineWidth = 1;
    for (const [a, b] of boxes) {
      if (!b) continue;
      const box = rectOf(toScreen(a!), toScreen(b));
      ctx.fillRect(box.x, box.y, box.width, box.height);
      ctx.strokeRect(box.x, box.y, box.width, box.height);
    }
  }
  if (hover && (s.tool.kind === "pan" || s.tool.kind === "select")) {
    const link = linkAt(page, hover.raw);
    if (link && inRect(link.rect, hover.raw)) {
      const a = toScreen(link.rect);
      ctx.fillStyle = "#0a84d826";
      ctx.fillRect(a.x, a.y, link.rect.width * zoom, link.rect.height * zoom);
      const goal = link.url ?? doc.pages[(link.page ?? 0) - 1]?.label;
      if (goal) {
        ctx.font = "12px Roboto, sans-serif";
        const text = goal.length > 90 ? `${goal.slice(0, 89)}…` : goal;
        const top = a.y + link.rect.height * zoom + 4;
        ctx.fillStyle = "#1b1b1b";
        ctx.fillRect(a.x, top, ctx.measureText(text).width + 12, 20);
        ctx.fillStyle = "#f0f0f0";
        ctx.fillText(text, a.x + 6, top + 14);
      }
    }
  }
}
