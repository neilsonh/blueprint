import { backend, type Rescued } from "../bridge";
import { pictureOf } from "../markup/pictures";
import { get, isDirty, set, useStore, type Doc, type Snapshot } from "./store";

const QUIET_MS = 1500;
const LONGEST_MS = 10_000;

type Kept = { present: Snapshot; revision: number; path: string };
export type SavedState = { snapshot: Snapshot; altered: boolean; page: number };

const kept = new Map<number, Kept>();
const pictures = new Map<number, Set<string>>();
const waiting = new Map<number, { timer: number; since: number }>();
const lines = new Map<number, Promise<unknown>>();
let warned = false;

const find = (id: number) => get().docs.find((doc) => doc.id === id);
const current = (doc: Doc) => {
  const last = kept.get(doc.id);
  return !!last && last.present === doc.present && last.revision === doc.revision && last.path === doc.path;
};

export function inLine<T>(id: number, work: () => Promise<T>): Promise<T> {
  const turn = (lines.get(id) ?? Promise.resolve()).then(work, work);
  const settled = turn.catch(() => {});
  lines.set(id, settled);
  void settled.then(() => lines.get(id) === settled && lines.delete(id));
  return turn;
}

async function write(id: number) {
  const doc = find(id);
  if (!doc?.info || !isDirty(doc) || current(doc)) return;
  const { present, revision, path } = doc;
  const sent = pictures.get(id) ?? new Set<string>();
  pictures.set(id, sent);
  for (const { picture } of present.markups) {
    const known = picture && !sent.has(picture) ? pictureOf(picture) : undefined;
    if (!picture || !known) continue;
    await backend.keepPicture(id, picture, known.data);
    sent.add(picture);
  }
  const state: SavedState = { snapshot: present, altered: doc.altered, page: doc.page };
  await backend.keep(id, JSON.stringify(state));
  kept.set(id, { present, revision, path });
}

function stopWaiting(id: number) {
  window.clearTimeout(waiting.get(id)?.timer);
  waiting.delete(id);
}

function schedule(id: number) {
  const since = waiting.get(id)?.since ?? performance.now();
  window.clearTimeout(waiting.get(id)?.timer);
  const pause = Math.max(0, Math.min(QUIET_MS, since + LONGEST_MS - performance.now()));
  const timer = window.setTimeout(() => {
    waiting.delete(id);
    inLine(id, () => write(id)).catch(() => {
      if (!warned) set({ notice: "Unsaved changes can't be backed up right now. Save often." });
      warned = true;
    });
  }, pause);
  waiting.set(id, { timer, since });
}

function forget(id: number) {
  stopWaiting(id);
  void inLine(id, async () => {
    kept.delete(id);
    pictures.delete(id);
    await backend.forget(id);
  }).catch(() => {});
}

export function watchRecovery() {
  return useStore.subscribe((now, before) => {
    if (now.docs === before.docs) return;
    for (const doc of before.docs) if (!now.docs.some((other) => other.id === doc.id)) forget(doc.id);
    for (const doc of now.docs) {
      const old = before.docs.find((other) => other.id === doc.id);
      if (old === doc) continue;
      if (!isDirty(doc)) {
        if (old && isDirty(old)) forget(doc.id);
      } else if (doc.info && !current(doc) && (!old || old.present !== doc.present || old.info !== doc.info || old.revision !== doc.revision || old.path !== doc.path)) schedule(doc.id);
    }
  });
}

export const keepNow = (id: number) => inLine(id, () => write(id));

export const settling = () => lines.size > 0;

export async function settled(dropping = false) {
  if (dropping) for (const { id } of get().docs) forget(id);
  await Promise.all(lines.values());
}

export async function lookForLost() {
  const files: Rescued[] = await backend.recoverable().catch(() => []);
  if (files.length) set({ dialog: { kind: "recover", files } });
}
