import { X } from "@phosphor-icons/react";
import { useState } from "react";
import { readingsOf } from "../markup/measure";
import { LABELS } from "../markup/types";
import { activeDoc, scaleOf, selected, useStore } from "../state/store";

export function Readings() {
  const chosen = useStore((s) => (s.selection.length === 1 && !s.markupsHidden ? selected(s)[0] : undefined));
  const feet = useStore((s) => (chosen ? (scaleOf(activeDoc(s), chosen.page)?.feetPerPoint ?? null) : null));
  const [closed, setClosed] = useState<string | null>(null);
  if (!chosen || closed === chosen.id) return null;
  const readings = readingsOf(chosen, feet);
  if (!readings.length) return null;
  return (
    <div className="readings">
      <header>
        <button aria-label="Close" onClick={() => setClosed(chosen.id)}><X size={12} /></button>
        {LABELS[chosen.kind].replace(" Measurement", "")}
      </header>
      <dl>
        {readings.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
