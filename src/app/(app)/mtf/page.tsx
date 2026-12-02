"use client";
import { useEffect, useRef, useState } from "react";

const SYMBOLS = ["XAU/USD", "BTC/USD", "ETH/USD", "EUR/USD", "GBP/USD", "USD/JPY"];
const TFS = [
  { k: "1min", l: "M1", s: 60 },
  { k: "5min", l: "M5", s: 300 },
  { k: "15min", l: "M15", s: 900 },
  { k: "30min", l: "M30", s: 1800 },
  { k: "1h", l: "H1", s: 3600 },
  { k: "4h", l: "H4", s: 14400 },
];
const EVERY = [5, 10, 15, 30, 60];

type Side = "bull" | "bear";
type Group = "QM" | "RBS" | "SBR" | "TL" | "ICT" | "SNR";
const GROUPS: { k: Group; l: string }[] = [
  { k: "QM", l: "QM" },
  { k: "RBS", l: "RBS" },
  { k: "SBR", l: "SBR" },
  { k: "TL", l: "Trendline" },
  { k: "ICT", l: "ICT" },
  { k: "SNR", l: "SNR" },
];

type Model = { name: string; group: Group; side: Side; w: number; entry: number; sl: number; tp: number; rr: number; note: string };
type Best = { name: string; group: Group; entry: number; sl: number; tp1: number; tp2: number; rr: number; entryType: "LIMIT" | "MARKET" };
type Line = { kind: "support" | "resistance"; now: number; state: "bounce" | "break" | "near" };
type Full = {
  tf: string; error: null; price: number; atr: number; score: number; direction: "BUY" | "SELL" | "WAIT";
  bull: number; bear: number; best: Best | null; models: Model[]; lines: Line[];
  bias: Side | null; biasFrom: string; confluence: boolean; candleTime: string; reason: string;
};
type Bad = { tf: string; error: string };
type Res = Full | Bad;
type Data = { symbol: string; source: string; note: string; results: Res[]; at: string };
type Hist = { at: string; symbol: string; tf: string; direction: string; model: string; entry: number; sl: number; tp1: number; score: number };

const isOk = (r: Res): r is Full => r.error === null;
const fmt = (n: number | null | undefined) => (n == null ? "-" : Math.abs(n) >= 100 ? n.toFixed(2) : n.toFixed(5));
const pad = (n: number) => String(n).padStart(2, "0");
function cd(sec: number) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function beep() {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AC();
    [660, 880].forEach((fq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g);
      g.connect(ctx.destination);
      o.frequency.value = fq;
      g.gain.value = 0.1;
      o.start(ctx.currentTime + i * 0.2);
      o.stop(ctx.currentTime + i * 0.2 + 0.15);
    });
  } catch {}
}

function theme(d: string) {
  return d === "BUY"
    ? { box: "border-green-500/50 bg-gradient-to-br from-green-500/20 to-green-950/10", text: "text-green-400", hex: "#22c55e", icon: "▲" }
    : d === "SELL"
    ? { box: "border-red-500/50 bg-gradient-to-br from-red-500/20 to-red-950/10", text: "text-red-400", hex: "#ef4444", icon: "▼" }
    : { box: "border-neutral-800 bg-neutral-900/60", text: "text-neutral-400", hex: "#737373", icon: "◆" };
}

function Head(props: { l: string; s: number; now: number; price?: number }) {
  const { l, s, now, price } = props;
  const rem = now ? s - (Math.floor(now / 1000) % s) : 0;
  const pct = now ? ((s - rem) / s) * 100 : 0;
  const hot = now > 0 && rem <= 10;
  return (
    <>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-black/40 px-2 py-0.5 text-sm font-bold">{l}</span>
          <span className={`font-mono text-sm tabular-nums ${hot ? "animate-pulse text-amber-400" : "text-neutral-300"}`}>{now ? cd(rem) : "--:--"}</span>
        </div>
        {price !== undefined && <span className="font-mono text-xs text-neutral-400">{fmt(price)}</span>}
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded bg-neutral-800/80">
        <div className={`h-1 rounded ${hot ? "bg-amber-400" : "bg-blue-500"}`} style={{ width: `${pct}%`, transition: "width 1s linear" }} />
      </div>
    </>
  );
}

function Card(props: { r: Full; l: string; s: number; now: number; flash: boolean; open: boolean; onToggle: () => void }) {
  const { r, l, s, now, flash, open, onToggle } = props;
  const th = theme(r.direction);
  return (
    <div
      onClick={onToggle}
      className={`cursor-pointer rounded-xl border p-4 transition-all duration-500 hover:brightness-110 ${th.box} ${flash ? "ring-4 ring-white/40 animate-pulse" : ""}`}
    >
      <Head l={l} s={s} now={now} price={r.price} />
      <div className="mt-3 flex items-center justify-between">
        <div className={`flex items-center gap-2 text-3xl font-black tracking-tight ${th.text}`}>
          <span className={r.direction !== "WAIT" ? "animate-bounce" : ""}>{th.icon}</span>
          {r.direction}
        </div>
        <div className="relative h-12 w-12 rounded-full" style={{ background: `conic-gradient(${th.hex} ${r.score * 3.6}deg, #262626 0deg)`, transition: "all .6s" }}>
          <div className="absolute inset-1 flex items-center justify-center rounded-full bg-neutral-950 text-sm font-bold">{r.score}</div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1">
        {GROUPS.map((g) => {
          const m = r.models.filter((x) => x.group === g.k).sort((p, q) => q.w - p.w)[0];
          const cls = !m
            ? "border-neutral-800 text-neutral-600"
            : m.side === "bull"
            ? "border-green-600 bg-green-500/15 text-green-300"
            : "border-red-600 bg-red-500/15 text-red-300";
          return (
            <span key={g.k} className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${cls}`}>
              {m ? (m.side === "bull" ? "▲ " : "▼ ") : ""}{g.l}
            </span>
          );
        })}
        {r.confluence && <span className="rounded-full border border-amber-500 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">★ Confluence</span>}
      </div>

      {r.direction !== "WAIT" && r.best ? (
        <div className="mt-3 space-y-2">
          <div className="text-xs text-neutral-300">{r.reason}</div>
          <div className="grid grid-cols-4 gap-1.5">
            {[
              [r.best.entryType === "LIMIT" ? "Entry (limit)" : "Entry", fmt(r.best.entry), ""],
              ["SL", fmt(r.best.sl), "text-red-400"],
              ["TP1", fmt(r.best.tp1), "text-green-400"],
              ["TP2", fmt(r.best.tp2), "text-green-400"],
            ].map(([k, v, c]) => (
              <div key={k} className="rounded-lg bg-black/30 p-1.5">
                <div className="text-[10px] text-neutral-400">{k}</div>
                <div className={`font-mono text-xs font-semibold ${c}`}>{v}</div>
              </div>
            ))}
          </div>
          <div className="text-[11px] text-neutral-400">RR 1 : {r.best.rr}</div>
        </div>
      ) : (
        <div className="mt-3 text-xs text-neutral-400">{r.reason}</div>
      )}

      {open && (
        <div className="mt-3 space-y-2 border-t border-white/10 pt-3 text-xs" onClick={(e) => e.stopPropagation()}>
          <div className="text-neutral-400">
            Bias <b className={r.bias === "bull" ? "text-green-400" : r.bias === "bear" ? "text-red-400" : "text-neutral-500"}>{r.bias ?? "neutral"}</b>
            {" "}(ពី {r.biasFrom}) · bull {r.bull} vs bear {r.bear} · candle {r.candleTime}
          </div>
          {r.lines.map((ln, i) => (
            <div key={i} className="text-neutral-300">
              Trendline {ln.kind === "support" ? "↗ support" : "↘ resistance"} @ {fmt(ln.now)} ({ln.state})
            </div>
          ))}
          {r.models.length === 0 && <div className="text-neutral-500">គ្មាន model</div>}
          {r.models.map((m, i) => (
            <div key={i} className="rounded-lg bg-black/30 p-2">
              <div className="flex items-center justify-between">
                <span className={m.side === "bull" ? "font-semibold text-green-400" : "font-semibold text-red-400"}>{m.name}</span>
                <span className="text-neutral-400">w{m.w} · RR {m.rr}</span>
              </div>
              <div className="text-neutral-400">{m.note}</div>
              <div className="font-mono text-[11px] text-neutral-300">E {fmt(m.entry)} · SL {fmt(m.sl)} · TP {fmt(m.tp)}</div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-2 text-center text-[10px] text-neutral-600">{open ? "ចុចបិទ" : "ចុចមើលលម្អិត"}</div>
    </div>
  );
}

export default function MtfPage() {
  const [symbol, setSymbol] = useState("XAU/USD");
  const [sel, setSel] = useState<string[]>(TFS.map((t) => t.k));
  const [everySec, setEverySec] = useState(15);
  const [minScore, setMinScore] = useState(55);
  const [running, setRunning] = useState(true);
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [left, setLeft] = useState(0);
  const [hist, setHist] = useState<Hist[]>([]);
  const [sound, setSound] = useState(false);
  const [flashTf, setFlashTf] = useState<string[]>([]);
  const [openTf, setOpenTf] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const lastDir = useRef<Record<string, string>>({});
  const busy = useRef(false);
  const soundRef = useRef(false);
  const selKey = sel.join(",");

  useEffect(() => { soundRef.current = sound; }, [sound]);

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("mtf-history");
      if (raw) setHist(JSON.parse(raw));
    } catch {}
  }, []);

  useEffect(() => {
    if (!running || sel.length === 0) return;
    let alive = true;
    lastDir.current = {};
    const secs = TFS.filter((t) => sel.includes(t.k)).map((t) => t.s);
    const closeKey = () => secs.map((s) => Math.floor((Date.now() - 3000) / (s * 1000))).join(",");
    let prevKey = closeKey();
    let next = Date.now() + everySec * 1000;

    async function run() {
      if (busy.current) return;
      busy.current = true;
      setLoading(true);
      try {
        const r = await fetch(`/api/mtf?symbol=${encodeURIComponent(symbol)}&tfs=${sel.join(",")}&minScore=${minScore}`, { cache: "no-store" });
        const j = await r.json();
        if (!alive) return;
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        setData(j);
        setErr("");

        const changed: string[] = [];
        const rows: Hist[] = [];
        for (const x of j.results as Res[]) {
          if (!isOk(x)) continue;
          const prev = lastDir.current[x.tf];
          lastDir.current[x.tf] = x.direction;
          if (prev !== undefined && prev !== x.direction && x.direction !== "WAIT" && x.best) {
            changed.push(x.tf);
            rows.push({ at: j.at, symbol: j.symbol, tf: x.tf, direction: x.direction, model: x.best.name, entry: x.best.entry, sl: x.best.sl, tp1: x.best.tp1, score: x.score });
            if (typeof Notification !== "undefined" && Notification.permission === "granted") {
              new Notification(`${x.direction} ${j.symbol} ${x.tf}`, { body: `${x.best.name} | Entry ${fmt(x.best.entry)} | SL ${fmt(x.best.sl)} | TP1 ${fmt(x.best.tp1)}` });
            }
          }
        }
        if (changed.length) {
          if (soundRef.current) beep();
          setFlashTf(changed);
          setTimeout(() => setFlashTf([]), 2500);
          setHist((h) => {
            const n = [...rows, ...h].slice(0, 60);
            try { localStorage.setItem("mtf-history", JSON.stringify(n)); } catch {}
            return n;
          });
        }
      } catch (e: any) {
        if (alive) setErr(e.message);
      } finally {
        busy.current = false;
        if (alive) setLoading(false);
      }
    }

    run();
    const id = setInterval(() => {
      const ms = next - Date.now();
      setLeft(Math.max(0, Math.ceil(ms / 1000)));
      const k = closeKey();
      if (k !== prevKey) {
        prevKey = k;
        next = Date.now() + everySec * 1000;
        run();
        return;
      }
      if (ms <= 0) {
        next = Date.now() + everySec * 1000;
        run();
      }
    }, 1000);
    return () => { alive = false; clearInterval(id); };
  }, [running, symbol, selKey, everySec, minScore]);

  function toggleTf(k: string) {
    setSel((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : TFS.map((t) => t.k).filter((x) => x === k || prev.includes(x))));
  }
  function toggleSound() {
    const on = !sound;
    setSound(on);
    if (on) {
      beep();
      if (typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
    }
  }

  const oks: Full[] = data ? data.results.filter(isOk) : [];
  const nBuy = oks.filter((r) => r.direction === "BUY").length;
  const nSell = oks.filter((r) => r.direction === "SELL").length;
  const nWait = oks.filter((r) => r.direction === "WAIT").length;
  const total = Math.max(1, oks.length);
  const verdict = nBuy > nSell && nBuy >= 2 ? "BUY" : nSell > nBuy && nSell >= 2 ? "SELL" : "WAIT";
  const vt = theme(verdict);
  const sel2 = "rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-sm outline-none focus:border-neutral-500";

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-xl font-semibold">MTF Signals</h1>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${running ? "border-green-700 text-green-400" : "border-neutral-700 text-neutral-400"}`}>
          <span className="relative flex h-2 w-2">
            {running && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-75" />}
            <span className={`relative inline-flex h-2 w-2 rounded-full ${running ? "bg-green-500" : "bg-neutral-500"}`} />
          </span>
          {running ? (loading ? "កំពុងស្កេន" : "LIVE") : "ផ្អាក"}
        </span>
        {data && <span className="text-xs text-neutral-500">{data.source}</span>}
        <span className="ml-auto text-xs text-neutral-400">{running ? (loading ? "កំពុងស្កេន..." : `ស្កេនបន្ទាប់ក្នុង ${cd(left)}`) : ""}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select className={sel2} value={symbol} onChange={(e) => setSymbol(e.target.value)}>
          {SYMBOLS.map((s) => <option key={s}>{s}</option>)}
        </select>
        <div className="flex gap-1">
          {TFS.map((t) => (
            <button key={t.k} onClick={() => toggleTf(t.k)} className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${sel.includes(t.k) ? "border-blue-500 bg-blue-500/20 text-blue-300" : "border-neutral-700 text-neutral-500"}`}>
              {t.l}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-sm">
          ស្កេនរាល់
          <select className={sel2} value={everySec} onChange={(e) => setEverySec(+e.target.value)}>
            {EVERY.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          វិ
        </label>
        <label className="flex items-center gap-1 text-sm">
          Min
          <input type="number" min={30} max={100} className={`${sel2} w-16`} value={minScore} onChange={(e) => setMinScore(+e.target.value || 55)} />
        </label>
        <button onClick={() => setRunning(!running)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${running ? "bg-amber-600 hover:bg-amber-500" : "bg-green-600 hover:bg-green-500"}`}>
          {running ? "ផ្អាក" : "ចាប់ផ្តើម"}
        </button>
        <button onClick={toggleSound} className={`rounded-lg px-3 py-1.5 text-sm ${sound ? "bg-blue-600" : "bg-neutral-800"}`}>
          {sound ? "🔔 បើក" : "🔕 បិទ"}
        </button>
      </div>

      {err && <div className="rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-300">{err}</div>}
      {data?.note && <div className="rounded-lg border border-amber-800/60 bg-amber-950/30 p-2.5 text-xs text-amber-300">{data.note}</div>}

      {oks.length > 0 && (
        <div className={`rounded-xl border p-4 ${vt.box}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs text-neutral-400">សេចក្តីសន្និដ្ឋានគ្រប់ TF</div>
              <div className={`flex items-center gap-2 text-2xl font-black ${vt.text}`}>{vt.icon} {verdict === "WAIT" ? "មិនទាន់ស្របគ្នា" : `${verdict} ស្របគ្នា`}</div>
            </div>
            <div className="flex gap-4 text-sm">
              <span className="text-green-400">BUY {nBuy}</span>
              <span className="text-red-400">SELL {nSell}</span>
              <span className="text-neutral-400">WAIT {nWait}</span>
            </div>
          </div>
          <div className="mt-3 flex h-2 overflow-hidden rounded bg-neutral-800">
            <div className="bg-green-500 transition-all duration-700" style={{ width: `${(nBuy / total) * 100}%` }} />
            <div className="bg-neutral-600 transition-all duration-700" style={{ width: `${(nWait / total) * 100}%` }} />
            <div className="bg-red-500 transition-all duration-700" style={{ width: `${(nSell / total) * 100}%` }} />
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TFS.filter((t) => sel.includes(t.k)).map((t) => {
          const r = data?.results.find((x) => x.tf === t.k);
          if (!r) {
            return (
              <div key={t.k} className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-4">
                <Head l={t.l} s={t.s} now={now} />
                <div className="mt-6 text-center text-xs text-neutral-500">កំពុងផ្ទុក...</div>
              </div>
            );
          }
          if (!isOk(r)) {
            return (
              <div key={t.k} className="rounded-xl border border-red-900/60 bg-red-950/20 p-4">
                <Head l={t.l} s={t.s} now={now} />
                <div className="mt-3 text-xs text-red-300">{r.error}</div>
              </div>
            );
          }
          return (
            <Card key={t.k} r={r} l={t.l} s={t.s} now={now} flash={flashTf.includes(t.k)} open={openTf === t.k} onToggle={() => setOpenTf(openTf === t.k ? null : t.k)} />
          );
        })}
      </div>

      <div className="rounded-xl border border-neutral-800 p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-sm font-medium">ប្រវត្តិ signal</span>
          {hist.length > 0 && (
            <button className="text-xs text-neutral-400 underline" onClick={() => { setHist([]); try { localStorage.removeItem("mtf-history"); } catch {} }}>
              សម្អាត
            </button>
          )}
        </div>
        {hist.length === 0 ? <div className="text-sm text-neutral-500">មិនទាន់មាន (កត់ត្រាពេល signal ប្តូរ)</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-neutral-400"><tr><th className="py-1">ពេល</th><th>គូ</th><th>TF</th><th>ទិស</th><th>Model</th><th>Entry</th><th>SL</th><th>TP1</th><th>Score</th></tr></thead>
              <tbody>
                {hist.map((h, i) => (
                  <tr key={i} className="border-t border-neutral-800">
                    <td className="py-1">{new Date(h.at).toLocaleTimeString()}</td>
                    <td>{h.symbol}</td><td>{h.tf}</td>
                    <td className={h.direction === "BUY" ? "text-green-400" : "text-red-400"}>{h.direction}</td>
                    <td>{h.model}</td>
                    <td>{fmt(h.entry)}</td><td>{fmt(h.sl)}</td><td>{fmt(h.tp1)}</td><td>{h.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-neutral-500">សម្រាប់ការសិក្សា មិនមែនជាដំបូន្មានហិរញ្ញវត្ថុទេ។ Pattern ចាប់ដោយច្បាប់កូដ (ប្រហាក់ប្រហែល) សូម backtest/demo មុនប្រើពិត។</p>
    </div>
  );
}
