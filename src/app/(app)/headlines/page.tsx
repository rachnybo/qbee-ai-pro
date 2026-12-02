"use client";
import { useEffect, useRef, useState } from "react";

type Pick = {
  n: number; id: string; title: string; link: string; source: string; time: number;
  impact: "high" | "medium" | "low"; gold: string; usd: string; urgency: "breaking" | "recent" | "background"; reason: string;
};
type Src = { name: string; ok: boolean; count: number; error?: string };

const IMPACT_ORD: Record<string, number> = { high: 0, medium: 1, low: 2 };
const URG_ORD: Record<string, number> = { breaking: 0, recent: 1, background: 2 };

const goldTxt = (v: string) => (v === "bullish" ? "🟢 មាសឡើង" : v === "bearish" ? "🔴 មាសចុះ" : v === "mixed" ? "🟡 ចម្រុះ" : "⚪ មាសអព្យាក្រឹត");
const usdTxt = (v: string) => (v === "bullish" ? "USD ឡើង ↑" : v === "bearish" ? "USD ចុះ ↓" : v === "mixed" ? "USD ចម្រុះ" : "USD អព្យាក្រឹត");
const biasCls = (v: string) =>
  v === "bullish" ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
  : v === "bearish" ? "border-rose-500/30 bg-rose-500/15 text-rose-400"
  : "border-amber-500/30 bg-amber-500/15 text-amber-400";
const impactCls = (v: string) =>
  v === "high" ? "bg-rose-500/15 text-rose-400" : v === "medium" ? "bg-amber-500/15 text-amber-400" : "bg-zinc-500/15 text-zinc-400";
const urgTxt = (v: string) => (v === "breaking" ? "🔴 BREAKING" : v === "recent" ? "🟡 ថ្មីៗ" : "⚪ ផ្ទៃខាងក្រោយ");

function ago(min: number) {
  if (min < 1) return "ទើបតែ";
  if (min < 60) return `${Math.round(min)} នាទីមុន`;
  return `${Math.floor(min / 60)} ម៉ោង ${Math.round(min % 60)} នាទីមុន`;
}

async function jsonFetch(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const raw = await res.text();
  let j: any;
  try { j = JSON.parse(raw); } catch { throw new Error(`Server ${res.status}: ${raw.slice(0, 200)}`); }
  if (!res.ok) throw new Error(j.error || "Request failed");
  return j;
}

export default function HeadlinesPage() {
  const [hours, setHours] = useState(3);
  const [autoOn, setAutoOn] = useState(false);
  const [autoMin, setAutoMin] = useState(5);
  const [showLow, setShowLow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [data, setData] = useState<any>(null);
  const [sources, setSources] = useState<Src[]>([]);
  const [count, setCount] = useState(0);
  const [now, setNow] = useState<number | null>(null);
  const [perm, setPerm] = useState("");
  const busy = useRef(false);
  const lastKey = useRef("");
  const lastAlert = useRef("");
  const scanRef = useRef<(force: boolean) => void>(() => {});

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30000);
    if (typeof Notification !== "undefined") setPerm(Notification.permission);
    return () => clearInterval(id);
  }, []);

  function notify(title: string, body: string) {
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(title, { body });
    } catch {}
  }

  async function scan(force: boolean) {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError("");
    try {
      const r1 = await jsonFetch(`/api/headlines?hours=${hours}`);
      setSources(r1.sources);
      setCount(r1.count);
      if (r1.count === 0) throw new Error("មិនមានចំណងជើងពីប្រភពណាមួយទេ (មើលស្ថានភាពប្រភពខាងក្រោម)");
      if (!force && r1.key === lastKey.current) {
        setNote("គ្មានចំណងជើងថ្មីពីលើកមុន ដូច្នេះមិនហៅ AI (សន្សំលុយ)");
        return;
      }
      const j = await jsonFetch("/api/headlines-analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hours }),
      });
      lastKey.current = r1.key;
      setData(j);
      setSources(j.meta.sources);
      setNote("");
      if (j.summary.alertLevel === "alert") {
        const hot = j.picks.filter((p: Pick) => p.urgency === "breaking" && p.impact === "high");
        const k = hot.map((p: Pick) => p.id).join(",");
        if (k !== lastAlert.current) {
          lastAlert.current = k;
          notify("🚨 ព័ត៌មានធំ USD/មាស", hot[0]?.title || "");
        }
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }
  scanRef.current = scan;

  useEffect(() => {
    if (!autoOn) return;
    const id = setInterval(() => scanRef.current(false), autoMin * 60000);
    return () => clearInterval(id);
  }, [autoOn, autoMin]);

  async function askPermission() {
    if (typeof Notification === "undefined") return;
    setPerm(await Notification.requestPermission());
  }

  const picks: Pick[] = (data?.picks || [])
    .filter((p: Pick) => showLow || p.impact !== "low")
    .sort((a: Pick, b: Pick) => URG_ORD[a.urgency] - URG_ORD[b.urgency] || IMPACT_ORD[a.impact] - IMPACT_ORD[b.impact] || b.time - a.time);
  const hiddenLow = (data?.picks || []).filter((p: Pick) => p.impact === "low").length;
  const s = data?.summary;
  const sel = "rounded-lg border border-input bg-background px-3 py-1.5 text-sm outline-none focus:border-primary";

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-1 sm:p-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          News <span className="text-primary">Scanner</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          ស្កេនចំណងជើងព័ត៌មានពីប្រភពច្រើន ហើយ AI ជ្រើសតែអ្វីដែលប៉ះពាល់ USD និងមាស (ទិសដៅ, កម្រិតប៉ះពាល់, ភាពប្រញាប់)។ សម្រាប់ព័ត៌មានតាមកាលវិភាគ (NFP, CPI...) ប្រើទំព័រ News Signal។
        </p>
      </div>

      <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <select value={hours} onChange={(e) => setHours(Number(e.target.value))} className={sel}>
            {[1, 3, 6, 12].map((h) => <option key={h} value={h}>ចំណងជើង {h} ម៉ោងចុងក្រោយ</option>)}
          </select>
          <button onClick={() => scan(true)} disabled={loading} className="rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50">
            {loading ? "កំពុងស្កេន..." : "ស្កេន + AI ឥឡូវនេះ"}
          </button>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={autoOn} onChange={(e) => setAutoOn(e.target.checked)} className="accent-[oklch(0.8_0.15_85)]" />
            ស្កេនស្វ័យប្រវត្តិរៀងរាល់
          </label>
          <select value={autoMin} onChange={(e) => setAutoMin(Number(e.target.value))} className={sel} disabled={!autoOn}>
            {[3, 5, 10, 15].map((m) => <option key={m} value={m}>{m} នាទី</option>)}
          </select>
          {perm !== "granted" && perm !== "denied" && perm !== "" && (
            <button onClick={askPermission} className="rounded-lg border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">🔔 បើកការជូនដំណឹង</button>
          )}
          {perm === "granted" && <span className="text-xs text-emerald-400">🔔 បើក</span>}
        </div>
        <p className="text-[11px] text-muted-foreground">
          ការស្កេនស្វ័យប្រវត្តិហៅ AI តែពេលមានចំណងជើងថ្មី (សន្សំលុយ) ហើយទំព័រត្រូវបើកទុក។ AI អានតែចំណងជើង មិនមែនអត្ថបទពេញទេ។
        </p>
      </div>

      {error && <div className="break-words rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">{error}</div>}
      {note && <div className="rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">ℹ️ {note}</div>}
      {loading && (
        <div className="animate-pulse rounded-xl border border-border bg-card p-4 text-center text-sm text-muted-foreground">
          កំពុងទាញចំណងជើង និងឲ្យ AI វិភាគ... ប្រហែល 15–60 វិនាទី
        </div>
      )}

      {s && (
        <div className="space-y-4 rounded-2xl border border-primary/30 bg-card p-5 shadow-lg">
          {s.alertLevel === "alert" && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/15 p-3 text-sm font-semibold text-rose-200">🚨 មានព័ត៌មានធំទើបចេញ (BREAKING) ដែលអាចធ្វើឲ្យតម្លៃមាសចលនាខ្លាំង</div>
          )}
          {s.alertLevel === "watch" && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">👀 ត្រូវតាមដាន៖ មានព័ត៌មានគួរឲ្យចាប់អារម្មណ៍ តែមិនទាន់ដល់កម្រិតប្រកាសអាសន្ន</div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <div className={`rounded-xl border px-5 py-2 text-lg font-bold ${biasCls(s.goldBias)}`}>{goldTxt(s.goldBias)}</div>
            <div className="rounded-xl border border-border px-4 py-2 text-sm">{usdTxt(s.usdBias)}</div>
            <div className="text-xs text-muted-foreground">Confidence {s.confidence}%</div>
          </div>
          {s.topDriver && <div className="text-sm"><b className="text-primary">កត្តាសំខាន់៖ </b>{s.topDriver}</div>}
          {s.advice && <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm"><b className="text-primary">💡 ណែនាំ៖ </b>{s.advice}</div>}
          <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
            <span className="rounded-md border border-border px-2 py-0.5">🤖 {data.meta.model}</span>
            <span className="rounded-md border border-border px-2 py-0.5">⏱ {data.meta.seconds}s</span>
            <span className="rounded-md border border-border px-2 py-0.5">បានស្កេន {data.meta.scanned} ចំណងជើង</span>
            <span className="rounded-md border border-border px-2 py-0.5">ពាក់ព័ន្ធ {data.picks.length}</span>
          </div>
        </div>
      )}

      {data && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold">ព័ត៌មានដែលប៉ះពាល់ ({picks.length})</div>
            {hiddenLow > 0 && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={showLow} onChange={(e) => setShowLow(e.target.checked)} className="accent-[oklch(0.8_0.15_85)]" />
                បង្ហាញកម្រិតទាបផង ({hiddenLow})
              </label>
            )}
          </div>
          {picks.length === 0 && <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">មិនមានព័ត៌មានដែលប៉ះពាល់ USD/មាស គួរឲ្យកត់សម្គាល់ក្នុងចន្លោះពេលនេះទេ។</div>}
          {picks.map((p) => (
            <div key={p.id} className={`rounded-xl border bg-card p-4 ${p.urgency === "breaking" ? "border-rose-500/40" : "border-border"}`}>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="font-semibold">{urgTxt(p.urgency)}</span>
                <span className={`rounded px-1.5 py-0.5 font-semibold uppercase ${impactCls(p.impact)}`}>{p.impact}</span>
                <span className="text-muted-foreground">{p.source}{now != null ? ` · ${ago((now - p.time) / 60000)}` : ""}</span>
              </div>
              <a href={p.link} target="_blank" rel="noopener noreferrer" className="mt-1.5 block text-sm font-medium leading-snug hover:text-primary">{p.title}</a>
              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                <span className={`rounded-md border px-2 py-0.5 ${biasCls(p.gold)}`}>{goldTxt(p.gold)}</span>
                <span className="rounded-md border border-border px-2 py-0.5">{usdTxt(p.usd)}</span>
              </div>
              {p.reason && <div className="mt-2 text-xs leading-relaxed text-muted-foreground">{p.reason}</div>}
            </div>
          ))}
        </div>
      )}

      {sources.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="mb-2 text-sm font-semibold">ប្រភព ({count} ចំណងជើងរួម)</div>
          <div className="flex flex-wrap gap-2 text-[11px]">
            {sources.map((x) => (
              <span key={x.name} className={`rounded-md border px-2 py-1 ${x.ok ? "border-emerald-500/30 text-emerald-400" : "border-rose-500/30 text-rose-400"}`} title={x.error || ""}>
                {x.ok ? "✅" : "❌"} {x.name}{x.ok ? ` (${x.count})` : x.error ? ` · ${x.error}` : ""}
              </span>
            ))}
          </div>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        AI ប្រៀបធៀបតែចំណងជើង ហើយអាចខុស។ ព័ត៌មានចាស់ប្រហែលត្រូវបានគិតក្នុងតម្លៃរួចហើយ ដូច្នេះត្រូវបើកអត្ថបទដើមផ្ទៀងផ្ទាត់មុន trade។ មិនមែនជាដំបូន្មានវិនិយោគទេ។
      </p>
    </div>
  );
}
