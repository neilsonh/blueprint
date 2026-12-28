function parseNumber(text: string): number | null {
  const t = text.trim();
  if (t === "") return 0;
  let m = /^(\d+(?:\.\d+)?|\.\d+)$/.exec(t);
  if (m) return Number(m[1]);
  m = /^(\d+)\/(\d+)$/.exec(t);
  if (m) return Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
  m = /^(\d+)[\s-]+(\d+)\/(\d+)$/.exec(t);
  if (m) return Number(m[3]) > 0 ? Number(m[1]) + Number(m[2]) / Number(m[3]) : null;
  return null;
}

export function parseLength(text: string): number | null {
  const t = text.trim().replace(/[’′]/g, "'").replace(/[”″]/g, '"').replace(/''/g, '"');
  if (t === "") return null;
  let feet = 0;
  let inches = 0;
  const feetMark = t.indexOf("'");
  if (feetMark >= 0) {
    const f = parseNumber(t.slice(0, feetMark));
    const i = parseNumber(t.slice(feetMark + 1).trim().replace(/^-/, "").replace(/"$/, ""));
    if (f === null || i === null) return null;
    feet = f;
    inches = i;
  } else if (t.endsWith('"')) {
    const i = parseNumber(t.slice(0, -1));
    if (i === null) return null;
    inches = i;
  } else {
    const f = parseNumber(t);
    if (f === null) return null;
    feet = f;
  }
  const total = feet + inches / 12;
  return total > 0 && Number.isFinite(total) ? total : null;
}

export function formatLength(feet: number, precision = 16): string {
  let parts = Math.round(feet * 12 * precision);
  const ft = Math.floor(parts / (12 * precision));
  parts -= ft * 12 * precision;
  const inches = Math.floor(parts / precision);
  let numerator = parts - inches * precision;
  let denominator = precision;
  while (numerator > 0 && numerator % 2 === 0) {
    numerator /= 2;
    denominator /= 2;
  }
  return `${ft}'-${inches}${numerator ? ` ${numerator}/${denominator}` : ""}"`;
}
