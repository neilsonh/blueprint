import { useState } from "react";
import { findPage, webAddress } from "../engine/pages";
import type { Markup } from "../markup/types";
import { putMarkups } from "../state/documents";
import { activeDoc, get, set } from "../state/store";
import { placeLink } from "../state/tools";
import { Shell } from "./Dialogs";

export function LinkDialog({ markup, fresh }: { markup: Markup; fresh: boolean }) {
  const pages = activeDoc(get())?.pages ?? [];
  const [to, setTo] = useState<"page" | "web">(markup.target?.url ? "web" : "page");
  const [page, setPage] = useState(pages[(markup.target?.page ?? 0) - 1]?.label ?? "");
  const [web, setWeb] = useState(markup.target?.url ?? "");
  const [missed, setMissed] = useState(false);
  const save = () => {
    const target = { page: to === "page" ? findPage(pages, page) : null, url: to === "web" ? webAddress(web) : null };
    if (!target.page && !target.url) return setMissed(true);
    set({ dialog: null });
    if (fresh) placeLink({ ...markup, target });
    else putMarkups([{ ...markup, target }]);
  };
  const field = (value: typeof to, label: string, text: string, put: (text: string) => void, hint: string, list?: string) => (
    <label>
      <input type="radio" name="goal" checked={to === value} onChange={() => { setTo(value); setMissed(false); }} />
      {label}
      <input aria-label={label} className="grow" autoFocus={to === value} list={list} placeholder={hint} value={text} onFocus={() => setTo(value)} onChange={(event) => { put(event.target.value); setMissed(false); }} />
    </label>
  );
  return (
    <Shell title="Hyperlink">
      <form onSubmit={(event) => { event.preventDefault(); save(); }}>
        <div className="choices" role="radiogroup" aria-label="Goes to">
          {field("page", "Page", page, setPage, "A-201 or 14", "link-pages")}
          {field("web", "Web address", web, setWeb, "example.com")}
        </div>
        <datalist id="link-pages">{pages.map((one, i) => <option key={i} value={one.label} />)}</datalist>
        {missed && <p className="hint" role="alert">{to === "page" ? "No page has that number or label." : "That isn't a web address."}</p>}
        <div className="dialog-buttons">
          <span className="spacer" />
          <button type="button" className="button" onClick={() => set({ dialog: null })}>Cancel</button>
          <button className="button primary">OK</button>
        </div>
      </form>
    </Shell>
  );
}
