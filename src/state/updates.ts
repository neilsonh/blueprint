import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { native } from "../bridge";
import { allSaved } from "./documents";
import { get, set, setSettings } from "./store";

const PATIENCE_MS = 20_000;
let found: Update | null = null;

export async function lookForUpdate(asked: boolean) {
  if (!native || get().update?.ready || (get().update?.progress ?? null) !== null) return;
  try {
    const next = await check({ timeout: PATIENCE_MS });
    if (next) {
      found = next;
      set({ update: { version: next.version, progress: null, ready: false } });
    } else if (asked) set({ notice: `Blueprint ${await getVersion()} is the newest version.` });
  } catch {
    if (asked) set({ notice: "Couldn't check for updates. Check the internet connection and try again." });
  }
}

export async function installUpdate() {
  const waiting = get().update;
  if (!found || !waiting) return;
  if (!waiting.ready) {
    let [size, done] = [0, 0];
    const show = (progress: number) => set({ update: { ...waiting, progress, ready: false } });
    show(0);
    try {
      await found.download((event) => {
        if (event.event === "Started") size = event.data.contentLength ?? 0;
        if (event.event === "Progress") show(size ? Math.min(1, (done += event.data.chunkLength) / size) : 0);
      });
    } catch {
      return set({ update: waiting, notice: "The update couldn't be downloaded. Nothing was changed." });
    }
    set({ update: { ...waiting, progress: 1, ready: true } });
  }
  if (allSaved("update")) await restartUpdated();
}

export async function restartUpdated() {
  setSettings({ reopen: get().docs.map((doc) => doc.path) });
  try {
    await found?.install();
  } catch {
    setSettings({ reopen: [] });
    set({ notice: "The update couldn't be installed. Nothing was changed." });
  }
}
