import { boundsOf, type PagePoint } from "../engine/geometry";
import { moveBy } from "../markup/edit";
import type { Markup } from "../markup/types";
import { addMarkups, removeMarkups } from "./documents";
import { activeDoc, activePage, get, selected, set } from "./store";

const STEP = 12;
let copied: Markup[] = [];
let pastes = 0;

function writeNow(text: string) {
  const enable = (event: Event) => event.preventDefault();
  const fill = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    event.clipboardData?.setData("text/plain", text);
  };
  document.addEventListener("beforecopy", enable, true);
  document.addEventListener("copy", fill, true);
  document.execCommand("copy");
  document.removeEventListener("beforecopy", enable, true);
  document.removeEventListener("copy", fill, true);
}

export function copy() {
  const { textRects } = get();
  if (textRects?.text) return void navigator.clipboard.writeText(textRects.text);
  const chosen = selected(get());
  if (!chosen.length) return;
  copied = chosen;
  writeNow(chosen.map((markup) => markup.text || markup.subject).join("\n"));
  pastes = 0;
}

export function cut() {
  if (!selected(get()).length) return;
  copy();
  removeMarkups(get().selection);
}

export const canPaste = () => copied.length > 0;

export function paste(at?: PagePoint) {
  const doc = activeDoc(get());
  if (!doc || !copied.length) return;
  const page = activePage(get());
  pastes++;
  const box = boundsOf(copied.flatMap((markup) => markup.points));
  const samePage = copied[0]!.page === page;
  const [dx, dy] = at ? [at.x - box.x - box.width / 2, at.y - box.y - box.height / 2] : samePage ? [STEP * pastes, STEP * pastes] : [0, 0];
  const now = new Date().toISOString();
  const made = copied.map((markup) => ({ ...moveBy({ ...markup, locked: false }, dx, dy), id: crypto.randomUUID(), page, source: null, native: false, replies: [], created: now, modified: now, author: get().settings.author }));
  addMarkups(made);
  set({ selection: made.map((markup) => markup.id), tool: get().tool.kind === "select" ? { kind: "select" } : { kind: "pan" } });
}

export function duplicate() {
  copy();
  paste();
}

export function selectAll() {
  const doc = activeDoc(get());
  const page = activePage(get());
  if (doc) set({ tool: { kind: "select" }, selection: doc.present.markups.filter((markup) => markup.page === page).map((markup) => markup.id) });
}
