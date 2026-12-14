import Link from "next/link";
import { Fragment } from "react";

/**
 * A small Markdown renderer for the knowledge base articles (our own, trusted text).
 * Supports headings, paragraphs, lists (one nested level, - [ ] checklists), tables, images, quotes, rules,
 * **bold**, *italic*, `code` and [links](/path). No HTML is passed through.
 */

type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "ul" | "ol"; items: { text: string; children: string[]; check: boolean }[] }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "quote"; text: string }
  | { t: "images"; images: { alt: string; src: string }[] }
  | { t: "hr" };

const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

function parse(md: string): Block[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) {
      i++;
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(t);
    if (h) {
      out.push({ t: "h", level: h[1].length, text: h[2] });
      i++;
      continue;
    }
    if (/^-{3,}$/.test(t)) {
      out.push({ t: "hr" });
      i++;
      continue;
    }
    if (/^(!\[[^\]]*\]\([^)]+\)\s*)+$/.test(t)) {
      out.push({ t: "images", images: [...t.matchAll(IMAGE)].map((m) => ({ alt: m[1], src: m[2] })) });
      i++;
      continue;
    }
    if (t.startsWith(">")) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) buf.push(lines[i++].trim().replace(/^>\s?/, ""));
      out.push({ t: "quote", text: buf.join(" ") });
      continue;
    }
    if (t.startsWith("|") && lines[i + 1]?.trim().match(/^\|?[\s:-]+\|/)) {
      const head = cells(t);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(cells(lines[i++]));
      out.push({ t: "table", head, rows });
      continue;
    }
    const li = /^(-|\*|\d+\.)\s+(.*)$/.exec(t);
    if (li && !/^\s/.test(line)) {
      const ordered = /\d/.test(li[1]);
      const items: { text: string; children: string[]; check: boolean }[] = [];
      while (i < lines.length) {
        const l = lines[i];
        const top = /^(-|\*|\d+\.)\s+(.*)$/.exec(l);
        const sub = /^\s{2,}(-|\*|\d+\.)\s+(.*)$/.exec(l);
        if (top && ordered === /\d/.test(top[1])) {
          const check = /^\[[ x]\]\s/.test(top[2]);
          items.push({ text: check ? top[2].slice(4) : top[2], children: [], check });
        } else if (sub && items.length) items[items.length - 1].children.push(sub[2]);
        else if (l.trim() && /^\s{2,}\S/.test(l) && items.length) {
          const last = items[items.length - 1];
          if (last.children.length) last.children[last.children.length - 1] += " " + l.trim();
          else last.text += " " + l.trim();
        } else break;
        i++;
      }
      out.push({ t: ordered ? "ol" : "ul", items });
      continue;
    }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|-{3,}$|>|\||(-|\*|\d+\.)\s)/.test(lines[i].trim())) buf.push(lines[i++].trim());
    if (!buf.length) buf.push(lines[i++].trim());
    out.push({ t: "p", text: buf.join(" ") });
  }
  return out;
}

/** Inline formatting: **bold**, *italic*, `code`, [link](href); `kb:slug` links go to another article under `base`. */
function Inline({ text, base }: { text: string; base: string }) {
  const parts: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) parts.push(text.slice(last, m.index));
    const s = m[0];
    if (s.startsWith("**")) parts.push(<strong key={k++} className="font-semibold text-foreground">{s.slice(2, -2)}</strong>);
    else if (s.startsWith("`")) parts.push(<code key={k++} className="rounded bg-muted px-1 py-0.5 text-[0.9em]">{s.slice(1, -1)}</code>);
    else if (s.startsWith("[")) {
      const [, label, raw] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(s)!;
      // kb:slug links to another article in the same knowledge base.
      const href = raw.startsWith("kb:") ? `${base}/${raw.slice(3)}` : raw;
      parts.push(
        href.startsWith("/") ? (
          <Link key={k++} href={href} className="font-medium text-primary underline-offset-2 hover:underline">
            {label}
          </Link>
        ) : (
          <a key={k++} href={href} target="_blank" rel="noreferrer" className="font-medium text-primary underline-offset-2 hover:underline">
            {label}
          </a>
        ),
      );
    } else parts.push(<em key={k++}>{s.slice(1, -1)}</em>);
    last = m.index! + s.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

export function Markdown({ source, base }: { source: string; base: string }) {
  const blocks = parse(source);
  return (
    <div className="space-y-4 text-[15px] leading-relaxed text-foreground/90">
      {blocks.map((b, n) => {
        switch (b.t) {
          case "h": {
            const cls = ["", "text-2xl font-bold", "mt-8 text-xl font-bold", "mt-6 text-lg font-semibold", "mt-4 font-semibold"][b.level];
            const id = b.text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
            const Tag = (["h1", "h2", "h3", "h4"] as const)[b.level - 1];
            return (
              <Tag key={n} id={id} className={`${cls} scroll-mt-20 text-foreground`}>
                <Inline base={base} text={b.text} />
              </Tag>
            );
          }
          case "p":
            return (
              <p key={n}>
                <Inline base={base} text={b.text} />
              </p>
            );
          case "hr":
            return <hr key={n} className="my-6" />;
          case "quote":
            return (
              <div key={n} className="rounded-lg border-l-4 border-primary bg-primary/5 px-4 py-3 text-sm">
                <Inline base={base} text={b.text} />
              </div>
            );
          case "images":
            return (
              <div key={n} className="flex flex-wrap gap-3">
                {b.images.map((im) => (
                  <figure key={im.src} className="w-44 sm:w-52">
                    <a href={im.src} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element -- static screenshots from /public */}
                      <img src={im.src} alt={im.alt} loading="lazy" className="w-full rounded-xl border bg-muted shadow-sm" />
                    </a>
                    {im.alt && <figcaption className="mt-1 text-xs text-muted-foreground">{im.alt}</figcaption>}
                  </figure>
                ))}
              </div>
            );
          case "table":
            return (
              <div key={n} className="overflow-x-auto rounded-xl border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60">
                    <tr>
                      {b.head.map((h, j) => (
                        <th key={j} className="px-3 py-2 text-left font-semibold">
                          <Inline base={base} text={h} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {b.rows.map((r, j) => (
                      <tr key={j}>
                        {r.map((c, x) => (
                          <td key={x} className="px-3 py-2 align-top">
                            <Inline base={base} text={c} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "ul":
          case "ol": {
            const List = b.t;
            return (
              <List key={n} className={b.items.some((x) => x.check) ? "space-y-1.5" : `space-y-1.5 pl-6 ${b.t === "ol" ? "list-decimal" : "list-disc"}`}>
                {b.items.map((it, j) => (
                  <li key={j} className={it.check ? "flex gap-2" : undefined}>
                    {it.check && <span aria-hidden className="mt-1 inline-block size-4 shrink-0 rounded border border-muted-foreground/50" />}
                    <span>
                      <Inline base={base} text={it.text} />
                      {it.children.length > 0 && (
                        <ul className="mt-1 list-[circle] space-y-1 pl-5">
                          {it.children.map((c, x) => (
                            <li key={x}>
                              <Inline base={base} text={c} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </span>
                  </li>
                ))}
              </List>
            );
          }
        }
        return <Fragment key={n} />;
      })}
    </div>
  );
}

/** Level-2 headings, for the "On this page" list. */
export function headingsOf(source: string) {
  return parse(source)
    .filter((b): b is Extract<Block, { t: "h" }> => b.t === "h" && b.level === 2)
    .map((b) => ({ text: b.text.replace(/\*\*/g, ""), id: b.text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") }));
}
