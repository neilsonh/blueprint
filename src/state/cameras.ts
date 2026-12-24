import type { Camera } from "../engine/camera";

type View = { width: number; height: number };

const cameras = new Map<number, Camera>();
const views = new Map<number, View>();
const watchers = new Set<(pane: number) => void>();

export function writeCamera(pane: number, camera: Camera, view: View) {
  cameras.set(pane, camera);
  views.set(pane, view);
  for (const watcher of watchers) watcher(pane);
}

export const readView = (pane: number): View | null => views.get(pane) ?? null;
export function watchCamera(watcher: (pane: number) => void) {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

export const readCamera = (pane: number): Camera | null => cameras.get(pane) ?? null;
