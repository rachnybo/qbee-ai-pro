// Free headline sources (RSS). Only titles and links are used, never article text.
export type Headline = { id: string; title: string; link: string; source: string; time: number };
export type SourceStatus = { name: string; ok: boolean; count: number; error?: string };

const g = (q: string) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;

const FEEDS: { name: string; url: string }[] = [
  { name: "Google News · Gold/Fed/USD", url: g('gold price OR "Federal Reserve" OR "US dollar" OR "Treasury yields" when:1d') },
  { name: "Google News · US data", url: g('CPI OR NFP OR FOMC OR inflation OR "jobs report" OR "rate cut" when:1d') },
  { name: "Google News · Geopolitics/Trade", url: g("tariffs OR sanctions OR Iran OR Israel OR Ukraine OR China trade gold when:1d") },
  { name: "FXStreet", url: "https://www.fxstreet.com/rss/news" },
  { name: "Federal Reserve", url: "https://www.federalreserve.gov/feeds/press_all.xml" },
  { name: "Yahoo Finance · Gold", url: "https://feeds.finance.yahoo.com/rss/2.0/headline?s=GC=F&region=US&lang=en-US" },
];

export function decode(s: string) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, name: string) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decode(m[1]) : "";
}

export function parseFeed(xml: string, feed: string): Headline[] {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const out: Headline[] = [];
  for (const b of blocks) {
    let title = tag(b, "title");
    if (!title) continue;
    let link = tag(b, "link");
    if (!link) {
      const m = b.match(/<link[^>]*href="([^"]+)"/i);
      link = m ? m[1] : "";
    }
    const time = Date.parse(tag(b, "pubDate") || tag(b, "published") || tag(b, "updated") || tag(b, "dc:date"));
    if (!isFinite(time)) continue;
    let source = tag(b, "source") || feed;
    // Google News titles end with " - Source Name"
    if (feed.startsWith("Google News")) {
      const i = title.lastIndexOf(" - ");
      if (i > 20) {
        if (!tag(b, "source")) source = title.slice(i + 3);
        title = title.slice(0, i);
      }
    }
    out.push({ id: "", title, link, source, time });
  }
  return out;
}

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 70);

export async function fetchHeadlines(hours: number) {
  const since = Date.now() - hours * 3600 * 1000;
  const sources: SourceStatus[] = [];
  const all: Headline[] = [];

  await Promise.all(
    FEEDS.map(async (f) => {
      try {
        const res = await fetch(f.url, {
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; ICTHub/1.0)",
            Accept: "application/rss+xml, application/xml, text/xml, */*",
          },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const items = parseFeed(await res.text(), f.name);
        sources.push({ name: f.name, ok: true, count: items.length });
        all.push(...items);
      } catch (e: any) {
        sources.push({ name: f.name, ok: false, count: 0, error: String(e?.message || e).slice(0, 80) });
      }
    })
  );

  const seen = new Set<string>();
  const items = all
    .filter((h) => h.time >= since && h.time <= Date.now() + 5 * 60000)
    .sort((a, b) => b.time - a.time)
    .filter((h) => {
      const k = norm(h.title);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 80)
    .map((h, i) => ({ ...h, id: `${h.time}-${i}` }));

  sources.sort((a, b) => a.name.localeCompare(b.name));
  return { items, sources };
}

// Cheap change detector: the page only pays for an AI scan when the newest headlines changed.
export function keyOf(items: Headline[]) {
  const s = items.slice(0, 12).map((h) => norm(h.title)).join("|");
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h >>> 0);
}

export const clampHours = (v: string | null) => Math.min(12, Math.max(1, Number(v) || 3));
