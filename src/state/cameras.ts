import type { Camera } from "../engine/camera";

const cameras = new Map<number, Camera>();
export const writeCamera = (pane: number, camera: Camera) => void cameras.set(pane, camera);
export const readCamera = (pane: number): Camera | null => cameras.get(pane) ?? null;
