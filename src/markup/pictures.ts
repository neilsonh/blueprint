export type Picture = { bitmap: ImageBitmap; data: string };

const LARGEST = 4096;
const JPEG_QUALITY = 0.92;
const known = new Map<string, Picture>();
const listeners = new Set<() => void>();

export const pictureOf = (id: string) => known.get(id);

export function onPicture(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function keep(id: string, picture: Picture) {
  known.set(id, picture);
  for (const listener of listeners) listener();
}

export const encoded = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("The picture couldn't be read."));
    reader.readAsDataURL(blob);
  });

export async function takePicture(file: Blob): Promise<string> {
  const whole = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!whole) throw new Error("That file isn't a picture Blueprint can read.");
  const scale = Math.min(1, LARGEST / Math.max(whole.width, whole.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(whole.width * scale)), Math.max(1, Math.round(whole.height * scale)));
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(whole, 0, 0, canvas.width, canvas.height);
  whole.close();
  const data = await encoded(await canvas.convertToBlob(file.type === "image/jpeg" ? { type: "image/jpeg", quality: JPEG_QUALITY } : { type: "image/png" }));
  const id = crypto.randomUUID();
  keep(id, { bitmap: canvas.transferToImageBitmap(), data });
  return id;
}

export async function keepPicture(id: string, data: string) {
  if (known.has(id)) return;
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  keep(id, { bitmap: await createImageBitmap(new Blob([bytes])), data });
}

let snapshot: { columns: number; rows: number; width: number; height: number } | null = null;
export const rememberSnapshot = (columns: number, rows: number, { width, height }: { width: number; height: number }) => void (snapshot = { columns, rows, width, height });
export const isSnapshot = (id: string) => {
  const bitmap = known.get(id)?.bitmap;
  return !!bitmap && bitmap.width === snapshot?.columns && bitmap.height === snapshot.rows;
};

export function sizeInPoints(id: string, page: { width: number; height: number }) {
  const { width, height } = known.get(id)!.bitmap;
  if (isSnapshot(id)) return { width: snapshot!.width, height: snapshot!.height };
  const scale = Math.min(0.75, (page.width * 0.4) / width, (page.height * 0.4) / height);
  return { width: width * scale, height: height * scale };
}
