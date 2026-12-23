export type Camera = { zoom: number; x: number; y: number };
export type Size = { width: number; height: number };

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 64;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function fit(page: Size, view: Size, margin = 24): Camera {
  const zoom = clamp(
    Math.min((view.width - margin * 2) / page.width, (view.height - margin * 2) / page.height),
    MIN_ZOOM,
    MAX_ZOOM,
  );
  return { zoom, x: (view.width - page.width * zoom) / 2, y: (view.height - page.height * zoom) / 2 };
}

export function zoomAt(camera: Camera, factor: number, screenX: number, screenY: number): Camera {
  const zoom = clamp(camera.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const k = zoom / camera.zoom;
  return { zoom, x: screenX - (screenX - camera.x) * k, y: screenY - (screenY - camera.y) * k };
}

export function pan(camera: Camera, dx: number, dy: number): Camera {
  return { zoom: camera.zoom, x: camera.x + dx, y: camera.y + dy };
}

export function toPage(camera: Camera, screenX: number, screenY: number) {
  return { x: (screenX - camera.x) / camera.zoom, y: (screenY - camera.y) / camera.zoom };
}

export function toScreen(camera: Camera, point: { x: number; y: number }) {
  return { x: point.x * camera.zoom + camera.x, y: point.y * camera.zoom + camera.y };
}
