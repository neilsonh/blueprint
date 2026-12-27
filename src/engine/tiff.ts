const SHORT = 3;
const LONG = 4;
const RATIONAL = 5;

export async function tiff(pixels: Uint8ClampedArray, width: number, height: number, dpi: number): Promise<Uint8Array<ArrayBuffer>> {
  const rgb = new Uint8Array(width * height * 3);
  for (let from = 0, to = 0; from < pixels.length; from += 4) {
    rgb[to++] = pixels[from]!;
    rgb[to++] = pixels[from + 1]!;
    rgb[to++] = pixels[from + 2]!;
  }
  const packed = new Uint8Array(await new Response(new Blob([rgb]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const data = 8 + packed.length + (packed.length % 2);
  const [bits, across, down, directory] = [data, data + 6, data + 14, data + 22];
  const tags: [number, number, number, number][] = [
    [256, LONG, 1, width], [257, LONG, 1, height], [258, SHORT, 3, bits], [259, SHORT, 1, 8], [262, SHORT, 1, 2], [273, LONG, 1, 8],
    [277, SHORT, 1, 3], [278, LONG, 1, height], [279, LONG, 1, packed.length], [282, RATIONAL, 1, across], [283, RATIONAL, 1, down], [296, SHORT, 1, 2],
  ];
  const out = new Uint8Array(directory + 2 + tags.length * 12 + 4);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, directory, true);
  out.set(packed, 8);
  for (let i = 0; i < 3; i++) view.setUint16(bits + i * 2, 8, true);
  for (const at of [across, down]) {
    view.setUint32(at, dpi, true);
    view.setUint32(at + 4, 1, true);
  }
  view.setUint16(directory, tags.length, true);
  tags.forEach(([tag, type, count, value], i) => {
    const at = directory + 2 + i * 12;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, count, true);
    if (type === SHORT && count === 1) view.setUint16(at + 8, value, true);
    else view.setUint32(at + 8, value, true);
  });
  return out;
}
