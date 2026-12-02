"use client";
import { useEffect, useRef, useState } from "react";

type Sel = { ict: boolean; smc: boolean; snr: boolean; flow: boolean };

const SYMBOLS = ["XAU/USD", "EUR/USD", "GBP/USD", "USD/JPY", "BTC/USD", "ETH/USD", "NAS100", "US30"];
const TFS = [
  { id: "1min", label: "M1", min: 1, chain: "M15 → M5 → M1" },
  { id: "5min", label: "M5", min: 5, chain: "H1 → M15 → M5" },
  { id: "15min", label: "M15", min: 15, chain: "H4 → H1 → M15" },
  { id: "30min", label: "M30", min: 30, chain: "H4 → H1 → M30" },
  { id: "1h", label: "H1", min: 60, chain: "D1 → H4 → H1" },
  { id: "4h", label: "H4", min: 240, chain: "W1 → D1 → H4" },
  { id: "1day", label: "D1", min: 1440, chain: "MN → W1 → D1" },
];
const CONCEPTS: { key: keyof Sel; label: string; hint: string }[] = [
  { key: "ict", label: "ICT", hint: "FVG · Premium/Discount · Kill Zone" },
  { key: "smc", label: "SMC", hint: "BOS/CHoCH · Order Block · Sweep" },
  { key: "snr", label: "SNR", hint: "Support / Resistance · Round number" },
  { key: "flow", label: "Order Flow", hint: "Delta · CVD · Absorption · POC" },
];
const AUTO = [
  { id: "off", label: "បិទ" },
  { id: "close", label: "ពេលបិទ candle (Entry TF)" },
  { id: "5", label: "រៀងរាល់ 5 នាទី" },
  { id: "15", label: "រៀងរាល់ 15 នាទី" },
  { id: "30", label: "រៀងរាល់ 30 នាទី" },
  { id: "60", label: "រៀងរាល់ 60 នាទី" },
];
const SKEY = "ai-signal-settings-v1";
const LKEY = "ai-signal-log-v1";

const fmt = (n: any) => (typeof n === "number" ? (Math.abs(n) >= 100 ? n.toFixed(2) : n.toFixed(5)) : "-");
const badgeCls = (d: string) =>
  d === "BUY" ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
  : d === "SELL" ? "border-rose-500/30 bg-rose-500/15 text-rose-400"
  : "border-amber-500/30 bg-amber-500/15 text-amber-400";
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Bangkok", hour12: false, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

function Cell({ label, value, tone = "" }: { label: string; value: any; tone?: string }) {
  return (
    <div className="rounded-lg border border-border bg-background/40 p-3">
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`mt-1 text-lg font-semibold tabular-nums ${tone}`}>{value ?? "-"}</div>
    </div>
  );
}

export default function AiSignalPage() {
  const [symbol, setSymbol] = useState("XAU/USD");
  const [tf, setTf] = useState("5min");
  const [sel, setSel] = useState<Sel>({ ict: true, smc: true, snr: true, flow: true });
  const [auto, setAuto] = useState("off");
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [log, setLog] = useState<any[]>([]);
  const [perm, setPerm] = useState("");
  const busy = useRef(false);
  const loaded = useRef(false);
  const lastSig = useRef("");
  const runRef = useRef<() => void>(() => {});

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(SKEY) || "null");
      if (s) {
        if (s.symbol) setSymbol(s.symbol);
        if (s.tf) setTf(s.tf);
        if (s.sel) setSel(s.sel);
        if (s.auto) setAuto(s.auto);
      }
      const l = JSON.parse(localStorage.getItem(LKEY) || "[]");
      if (Array.isArray(l)) setLog(l);
    } catch {}
    if (typeof Notification !== "undefined") setPerm(Notification.permission);
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (!loaded.current) return;
    try { localStorage.setItem(SKEY, JSON.stringify({ symbol, tf, sel, auto })); } catch {}
  }, [symbol, tf, sel, auto]);

  function toggle(k: keyof Sel) {
    const next = { ...sel, [k]: !sel[k] };
    if (!next.ict && !next.smc && !next.snr && !next.flow) return; // keep at least one concept
    setSel(next);
  }

  async function run() {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/signal-pro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol, entryTf: tf, concepts: sel }),
      });
      const raw = await res.text();
      let j: any;
      try { j = JSON.parse(raw); } catch { throw new Error(`Server ${res.status}: ${raw.slice(0, 200)}`); }
      if (!res.ok) throw new Error(j.error || "Request failed");
      setData(j);
      const a = j.analysis;
      const entry = {
        at: j.at, symbol: j.symbol, tf: j.entryTf, concepts: Object.keys(j.concepts).filter((k) => j.concepts[k]).join("+"),
        dir: a.direction, entry: a.entry, sl: a.sl, tp1: a.tp1, conf: a.confidence, cf: j.confluence ? `${j.confluence.ok}/${j.confluence.total}` : "-",
      };
      setLog((prev) => {
        const next = [entry, ...prev].slice(0, 20);
        try { localStorage.setItem(LKEY, JSON.stringify(next)); } catch {}
        return next;
      });
      if (a.direction === "BUY" || a.direction === "SELL") {
        const sig = `${j.symbol}|${j.entryTf}|${a.direction}|${Math.round(a.entry)}`;
        if (sig !== lastSig.current) {
          lastSig.current = sig;
          try {
            if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(`📈 ${a.direction} ${j.symbol}`, { body: `${a.setup || ""} · Entry ${fmt(a.entry)}` });
          } catch {}
        }
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }
  runRef.current = run;

  // Auto mode: run at every candle close of the entry timeframe, or every N minutes
  useEffect(() => {
    if (auto === "off") return;
    let timer: ReturnType<typeof setTimeout>;
    const tfMs = (TFS.find((t) => t.id === tf)?.min || 5) * 60000;
    const schedule = () => {
      const delay = auto === "close" ? tfMs - (Date.now() % tfMs) + 4000 : Number(auto) * 60000;
      timer = setTimeout(() => { runRef.current(); schedule(); }, delay);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [auto, tf]);

  async function askPermission() {
    if (typeof Notification === "undefined") return;
    setPerm(await Notification.requestPermission());
  }

  const a = data?.analysis;
  const cf = data?.confluence;
  const ev = data?.evidence;
  const cur = TFS.find((t) => t.id === tf)!;
  const conf = Math.max(0, Math.min(100, Number(a?.confidence) || 0));
  const sel2 = "w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none focus:border-primary";

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-1 sm:p-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          AI Signal <span className="text-primary">Pro</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          ជ្រើស concept (ICT · SMC · SNR · Order Flow) និង Timeframe ដែលអ្នកចង់ប្រើ។ AI ស្នើ signal ហើយ <b>កូដត្រួតពិនិត្យ confluence</b> ជាចំណុចៗមុនទទួលយក។
        </p>
      </div>

      <div className="space-y-5 rounded-2xl border border-border bg-card p-5">
        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <div>
            <label className="mb-1.5 block text-xs uppercase tracking-wider text-muted-foreground">Symbol</label>
            <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className={sel2}>
              {SYMBOLS.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs uppercase tracking-wider text-muted-foreground">Entry Timeframe (ជ្រើសតាមនាទី)</label>
            <div className="flex flex-wrap gap-2">
              {TFS.map((t) => (
                <button key={t.id} onClick={() => setTf(t.id)}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${tf === t.id ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}>
                  {t.label}
                </button>
              ))}
            </div>
            <div className="mt-1.5 text-[11px] text-muted-foreground">ខ្សែ Timeframe: Bias → Context → Entry = <b>{cur.chain}</b></div>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs uppercase tracking-wider text-muted-foreground">Concept ដែលប្រើ (ជ្រើសបានច្រើន)</label>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {CONCEPTS.map((c) => (
              <button key={c.key} onClick={() => toggle(c.key)}
                className={`rounded-xl border p-3 text-left transition ${sel[c.key] ? "border-primary bg-primary/10" : "border-border bg-background/40 opacity-70 hover:opacity-100"}`}>
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{c.label}</span>
                  <span className="text-sm">{sel[c.key] ? "✅" : "⬜"}</span>
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">{c.hint}</div>
              </button>
            ))}
          </div>
          {sel.flow && !["XAU/USD", "BTC/USD", "ETH/USD"].includes(symbol) && (
            <div className="mt-2 text-[11px] text-amber-300">⚠ Order Flow ពិតមានតែសម្រាប់ XAU/USD, BTC/USD, ETH/USD (ទិន្នន័យ Binance)។ Symbol នេះនឹងមិនមានទិន្នន័យ flow។</div>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <button onClick={run} disabled={loading}
            className="rounded-lg bg-primary px-6 py-3 font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50">
            {loading ? "AI កំពុងវិភាគ..." : "វិភាគ Signal"}
          </button>
          <div>
            <label className="mb-1.5 block text-[11px] uppercase tracking-wider text-muted-foreground">វិភាគស្វ័យប្រវត្តិ (ទំព័រត្រូវបើកទុក)</label>
            <select value={auto} onChange={(e) => setAuto(e.target.value)} className="rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:border-primary">
              {AUTO.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          {perm !== "granted" && perm !== "denied" && perm !== "" && (
            <button onClick={askPermission} className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground hover:text-foreground">🔔 បើកការជូនដំណឹង</button>
          )}
        </div>
        {auto !== "off" && (
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-2 text-[11px] text-amber-200/90">
            ⚠ ការវិភាគស្វ័យប្រវត្តិហៅ AI រាល់ដង (ថ្លៃ) ហើយចំណាយ 30–90 វិនាទី។ សម្រាប់ M1 ការដំណើរការគ្រប់ candle នឹងថ្លៃខ្លាំង ដូច្នេះណែនាំ M5 ឡើងទៅ។ Twelve Data free មានកំណត់ 8 request/នាទី និង 800/ថ្ងៃ (មួយដងប្រើ 3–4)។
          </div>
        )}
      </div>

      {loading && (
        <div className="animate-pulse rounded-xl border border-border bg-card p-4 text-center text-sm text-muted-foreground">
          កំពុងគណនា detector ({[sel.ict && "ICT", sel.smc && "SMC", sel.snr && "SNR", sel.flow && "Order Flow"].filter(Boolean).join(" + ")}) ហើយឲ្យ AI វិភាគ... 30–90 វិនាទី
        </div>
      )}
      {error && <div className="break-words rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">{error}</div>}

      {a && (
        <div className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs uppercase tracking-wider text-muted-foreground">{data.symbol} · {cur.label} · {Object.keys(data.concepts).filter((k) => data.concepts[k]).join(" + ").toUpperCase()}</div>
              <div className="mt-1 text-lg font-semibold leading-snug">{a.setup}</div>
              {a.entryModel && <div className="mt-1 text-xs text-muted-foreground">Model: {a.entryModel}</div>}
            </div>
            <div className={`rounded-xl border px-5 py-2 text-2xl font-bold tracking-wide ${badgeCls(a.direction)}`}>
              {a.direction}
              {a.direction !== "NO TRADE" && a.entryType ? <span className="ml-2 text-xs font-medium opacity-80">{a.entryType}</span> : null}
            </div>
          </div>

          {Array.isArray(a.warnings) && a.warnings.length > 0 && (
            <div className="space-y-1 rounded-lg border border-rose-500/25 bg-rose-500/10 p-3 text-sm text-rose-200">
              {a.warnings.map((w: string, i: number) => <div key={i}>⚠ {w}</div>)}
            </div>
          )}
          {a.newsRisk && a.newsRisk !== "none" && (
            <div className={`rounded-lg border p-3 text-sm ${a.newsRisk === "avoid" ? "border-rose-500/30 bg-rose-500/10 text-rose-200" : "border-amber-500/30 bg-amber-500/10 text-amber-200"}`}>
              <b>📰 ព័ត៌មាន ({a.newsRisk === "avoid" ? "គួរជៀសវាង" : "ប្រុងប្រយ័ត្ន"}): </b>{a.newsNote}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg border border-border bg-background/40 p-3"><div className="text-[11px] uppercase tracking-wider text-muted-foreground">Bias</div><div className="mt-1 font-semibold capitalize">{a.bias}</div></div>
            <div className="rounded-lg border border-border bg-background/40 p-3">
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-muted-foreground"><span>Confidence</span><span className="font-semibold text-foreground">{conf}%</span></div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${conf}%` }} /></div>
            </div>
          </div>

          {a.direction !== "NO TRADE" && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <Cell label="Entry" value={fmt(a.entry)} />
              <Cell label="Stop Loss" value={fmt(a.sl)} tone="text-rose-400" />
              <Cell label="TP 1" value={fmt(a.tp1)} tone="text-emerald-400" />
              <Cell label="TP 2" value={fmt(a.tp2)} tone="text-emerald-400" />
              <Cell label="R : R" value={a.rr} tone="text-primary" />
            </div>
          )}
          {a.waitFor ? <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm"><b className="text-primary">⏳ រង់ចាំ: </b>{a.waitFor}</div> : null}

          {cf && cf.total > 0 && (
            <div className="rounded-xl border border-border bg-background/30 p-4">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-sm font-semibold">✅ Confluence (កូដត្រួតពិនិត្យ)</div>
                <div className="text-sm font-bold tabular-nums">{cf.ok} / {cf.total}</div>
              </div>
              <div className="mb-3 h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full ${cf.ok / cf.total >= 0.5 ? "bg-emerald-500" : "bg-rose-500"}`} style={{ width: `${(cf.ok / cf.total) * 100}%` }} /></div>
              <ul className="space-y-1.5 text-sm">
                {cf.items.map((it: any, i: number) => (
                  <li key={i} className="flex gap-2">
                    <span className={it.ok ? "text-emerald-400" : "text-rose-400"}>{it.ok ? "✔" : "✖"}</span>
                    <span><span className="mr-1 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{it.concept}</span>{it.label}<span className="ml-1 text-xs text-muted-foreground">— {it.detail}</span></span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 text-[11px] text-muted-foreground">បើតិចជាង 50% កូដនឹងបដិសេធ signal ហើយ Confidence ត្រូវបានកំណត់ត្រឹមតាមពិន្ទុ។</div>
            </div>
          )}

          <div>
            <div className="mb-2 text-xs uppercase tracking-wider text-muted-foreground">ហេតុផលវិភាគ</div>
            <ul className="space-y-2 text-sm leading-relaxed">
              {(a.reasoning || []).map((r: string, i: number) => (
                <li key={i} className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /><span>{r}</span></li>
              ))}
            </ul>
          </div>

          {a.scenarios && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm"><div className="mb-1 text-xs font-semibold uppercase tracking-wider text-emerald-400">ករណីឡើង</div>{a.scenarios.bullish}</div>
              <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-3 text-sm"><div className="mb-1 text-xs font-semibold uppercase tracking-wider text-rose-400">ករណីចុះ</div>{a.scenarios.bearish}</div>
            </div>
          )}
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-amber-200/90"><span className="font-semibold">❌ Invalidation: </span>{a.invalidation}</div>

          {ev && (
            <details className="rounded-xl border border-border bg-background/30 p-4">
              <summary className="cursor-pointer text-sm font-semibold">🔎 ភស្តុតាងពី detector (មិនមែនពី AI)</summary>
              <div className="mt-3 space-y-4 text-xs leading-relaxed">
                <div className="text-muted-foreground">Session: <b className="text-foreground">{ev.session.name}</b>{ev.session.kz ? " ✅ Kill Zone" : ""}{ev.prevDay ? ` · PDH ${fmt(ev.prevDay.h)} · PDL ${fmt(ev.prevDay.l)}` : ""}</div>
                {ev.det.map((d: any) => (
                  <div key={d.tf} className="rounded-lg border border-border p-3">
                    <div className="mb-1 font-semibold">{d.name} · trend {d.trend} · ATR {fmt(d.atr)} · {d.pd.zone} ({(d.pd.pos * 100).toFixed(0)}%)</div>
                    <div>BOS/CHoCH: {d.events.map((e: any) => `${e.type} ${e.dir} @${fmt(e.level)}`).join(" · ") || "-"}</div>
                    <div>FVG: {d.fvgs.map((z: any) => `${z.dir} ${fmt(z.lo)}-${fmt(z.hi)}`).join(" · ") || "-"}</div>
                    <div>OB: {d.obs.map((z: any) => `${z.dir} ${fmt(z.lo)}-${fmt(z.hi)} (t${z.tested})`).join(" · ") || "-"}</div>
                    <div>Sweeps: {d.sweeps.map((s: any) => `${s.side} @${fmt(s.level)}`).join(" · ") || "-"}</div>
                    <div>Support: {d.support.map((g: any) => `${fmt(g.p)}×${g.n}`).join(" · ") || "-"} | Resistance: {d.resistance.map((g: any) => `${fmt(g.p)}×${g.n}`).join(" · ") || "-"}</div>
                  </div>
                ))}
                {ev.flow && (
                  <div className="rounded-lg border border-border p-3">
                    <div className="mb-1 font-semibold">Order Flow</div>
                    <div>net delta (10 candles) {ev.flow.last10.toFixed(2)} · buy share {ev.flow.buyPct}% · CVD {ev.flow.cvdUp ? "ឡើង" : "ចុះ"}</div>
                    <div>POC {fmt(ev.flow.poc)} · Value area {fmt(ev.flow.val)} - {fmt(ev.flow.vah)}</div>
                    <div>Flags: {ev.flow.flags.map((f: any) => f.kind).join(", ") || "-"}</div>
                  </div>
                )}
              </div>
            </details>
          )}

          <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
            <span className="rounded-md border border-border px-2 py-0.5">🤖 {data.meta.model}</span>
            <span className="rounded-md border border-border px-2 py-0.5">⏱ {data.meta.seconds}s</span>
            <span className="rounded-md border border-border px-2 py-0.5">{data.meta.chain.join(" → ")}</span>
            <span className="rounded-md border border-border px-2 py-0.5">{data.meta.flow ? "✅ Order Flow" : "— Order Flow"}</span>
            <span className="rounded-md border border-border px-2 py-0.5">{data.meta.news ? "✅ News" : "— News"}</span>
          </div>
          <p className="text-xs text-muted-foreground">ជាការវិភាគដោយ AI សម្រាប់ជំនួយប៉ុណ្ណោះ មិនមែនជាការផ្តល់ដំបូន្មានវិនិយោគ ឬធានាលទ្ធផលទេ។ សូមតេស្តលើ demo ជាមុន។</p>
        </div>
      )}

      {log.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="text-sm font-semibold">📒 ប្រវត្តិ Signal (រក្សាទុកក្នុង browser នេះ)</div>
            <button onClick={() => { setLog([]); try { localStorage.removeItem(LKEY); } catch {} }} className="text-xs text-muted-foreground hover:text-rose-400">លុបប្រវត្តិ</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead className="text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr><th className="py-2">ពេល</th><th>Symbol</th><th>TF</th><th>Concept</th><th>Signal</th><th>Entry</th><th>SL</th><th>TP1</th><th>Conf</th><th>Confluence</th></tr>
              </thead>
              <tbody>
                {log.map((l, i) => (
                  <tr key={i} className="border-t border-border">
                    <td className="py-2 text-xs text-muted-foreground">{when(l.at)}</td>
                    <td>{l.symbol}</td><td>{l.tf}</td><td className="text-xs uppercase">{l.concepts}</td>
                    <td className={l.dir === "BUY" ? "font-semibold text-emerald-400" : l.dir === "SELL" ? "font-semibold text-rose-400" : "text-amber-400"}>{l.dir}</td>
                    <td>{l.dir === "NO TRADE" ? "-" : fmt(l.entry)}</td><td className="text-rose-400">{l.dir === "NO TRADE" ? "-" : fmt(l.sl)}</td><td className="text-emerald-400">{l.dir === "NO TRADE" ? "-" : fmt(l.tp1)}</td>
                    <td>{l.conf}%</td><td>{l.cf}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
