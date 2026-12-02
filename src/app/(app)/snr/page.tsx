"use client";
import { useEffect, useRef, useState } from "react";
import type { IctResult } from "@/lib/ict-model";

const SYMBOLS = ["XAU/USD", "BTC/USD", "ETH/USD", "EUR/USD", "GBP/USD", "USD/JPY"];
const TFS = ["1min", "5min", "15min", "1h", "4h"];
const EVERY = [10, 15, 30, 60, 120, 300];
const TF_SEC: Record<string, number> = { "1min": 60, "5min": 300, "15min": 900, "1h": 3600, "4h": 14400 };
const CLOCKS = [
  { k: "1min", l: "M1", s: 60 },
  { k: "5min", l: "M5", s: 300 },
  { k: "15min", l: "M15", s: 900 },
  { k: "30min", l: "M30", s: 1800 },
  { k: "1h", l: "H1", s: 3600 },
  { k: "4h", l: "H4", s: 14400 },
  { k: "1day", l: "D1", s: 86400 },
];

const MODES = {
  scalp: { label: "Scalping", sub: "M5 · រាល់ 15 វិនាទី", tf: "5min", mode: "interval", everySec: 15, minScore: 55, minRR: 1.5 },
  day: { label: "Daily trade", sub: "M15 · ពេល candle បិទ", tf: "15min", mode: "close", everySec: 60, minScore: 60, minRR: 2 },
  swing: { label: "Swing", sub: "H4 · ពេល candle បិទ", tf: "4h", mode: "close", everySec: 60, minScore: 65, minRR: 3 },
} as const;

type Lvl = { p: number; touches: number; flip: boolean };
type Part = { name: string; side: "bull" | "bear" | null; pts: number; max: number; note: string };
type Sig = { direction: "BUY" | "SELL" | "WAIT"; entry: number | null; sl: number | null; tp1: number | null; tp2: number | null; rr: number | null; reason: string };
type Flow = {
  source: string; buyPct: number; sumD: number; cvd10: number; curDelta: number; curBuyPct: number; volRatio: number;
  absorption: "bull" | "bear" | null; divergence: "bull" | "bear" | null; bars: number[];
};
type Data = {
  symbol: string; tf: string; htf: string; price: number; atr: number; score: number; minScore: number;
  signal: Sig; parts: Part[]; levels: { support: Lvl[]; resistance: Lvl[] }; flow: Flow | null; source: string; note: string;
  candleTime: string; at: string; patterns?: Pats; ict?: IctResult | null;
};
type Pats = {
  flips: { kind: "RBS" | "SBR"; p: number; touches: number; retested: boolean; barsAgo: number }[];
  qm: { side: "BUY" | "SELL"; p: number; head: number; t: string; status: "waiting" | "tested" }[];
  trends: { dir: "UP" | "DOWN"; a: { t: string; p: number }; b: { t: string; p: number }; now: number; touches: number }[];
};
type Hist = { at: string; symbol: string; tf: string; direction: string; entry: number | null; sl: number | null; tp1: number | null; score: number };

const fmt = (n: number | null) => (n == null ? "-" : Math.abs(n) >= 100 ? n.toFixed(2) : n.toFixed(5));
const num = (n: number) => (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : n.toFixed(1));
const pad = (n: number) => String(n).padStart(2, "0");
function cd(sec: number) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function beep() {
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AC();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g);
      g.connect(ctx.destination);
      o.frequency.value = f;
      g.gain.value = 0.1;
      o.start(ctx.currentTime + i * 0.2);
      o.stop(ctx.currentTime + i * 0.2 + 0.15);
    });
  } catch {}
}

export default function SnrPage() {
  const [symbol, setSymbol] = useState("XAU/USD");
  const [tf, setTf] = useState("5min");
  const [mode, setMode] = useState<"interval" | "close">("interval");
  const [everySec, setEverySec] = useState(60);
  const [minScore, setMinScore] = useState(60);
  const [minRR, setMinRR] = useState(1.5);
  const [running, setRunning] = useState(true);
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [left, setLeft] = useState(0);
  const [hist, setHist] = useState<Hist[]>([]);
  const [sound, setSound] = useState(false);
  const [flash, setFlash] = useState(false);
  const [tick, setTick] = useState<"up" | "down" | "">("");
  const [now, setNow] = useState(0);
  const lastDir = useRef("");
  const lastPrice = useRef(0);
  const busy = useRef(false);
  const soundRef = useRef(false);

  useEffect(() => { soundRef.current = sound; }, [sound]);

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("snr-history");
      if (raw) setHist(JSON.parse(raw));
    } catch {}
  }, []);

  useEffect(() => {
    if (!running) return;
    let alive = true;
    const tfMs = TF_SEC[tf] * 1000;
    const nextAt = () => (mode === "close" ? (Math.floor(Date.now() / tfMs) + 1) * tfMs + 3000 : Date.now() + everySec * 1000);
    lastDir.current = "";
    lastPrice.current = 0;

    async function run() {
      if (busy.current) return;
      busy.current = true;
      setLoading(true);
      try {
        const r = await fetch(`/api/snr?symbol=${encodeURIComponent(symbol)}&tf=${tf}&minScore=${minScore}&minRR=${minRR}`, { cache: "no-store" });
        const j = await r.json();
        if (!alive) return;
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        if (lastPrice.current && j.price !== lastPrice.current) {
          setTick(j.price > lastPrice.current ? "up" : "down");
          setTimeout(() => setTick(""), 1200);
        }
        lastPrice.current = j.price;
        setData(j);
        setErr("");
        const d: string = j.signal.direction;
        if (d !== lastDir.current) {
          const first = lastDir.current === "";
          lastDir.current = d;
          if (!(first && d === "WAIT")) {
            const row: Hist = { at: j.at, symbol: j.symbol, tf: j.tf, direction: d, entry: j.signal.entry, sl: j.signal.sl, tp1: j.signal.tp1, score: j.score };
            setHist((h) => {
              const n = [row, ...h].slice(0, 50);
              try { localStorage.setItem("snr-history", JSON.stringify(n)); } catch {}
              return n;
            });
          }
          if (!first) {
            setFlash(true);
            setTimeout(() => setFlash(false), 2500);
          }
          if (d !== "WAIT") {
            if (soundRef.current) beep();
            if (typeof Notification !== "undefined" && Notification.permission === "granted") {
              new Notification(`${d} ${j.symbol}`, { body: `Entry ${fmt(j.signal.entry)} | SL ${fmt(j.signal.sl)} | TP1 ${fmt(j.signal.tp1)}` });
            }
          }
        }
      } catch (e: any) {
        if (alive) setErr(e.message);
      } finally {
        busy.current = false;
        if (alive) setLoading(false);
      }
    }

    run();
    let next = nextAt();
    const id = setInterval(() => {
      const ms = next - Date.now();
      setLeft(Math.max(0, Math.ceil(ms / 1000)));
      if (ms <= 0) {
        next = nextAt();
        run();
      }
    }, 1000);
    return () => { alive = false; clearInterval(id); };
  }, [running, symbol, tf, mode, everySec, minScore, minRR]);

  function applyMode(k: keyof typeof MODES) {
    const m = MODES[k];
    setTf(m.tf);
    setMode(m.mode);
    setEverySec(m.everySec);
    setMinScore(m.minScore);
    setMinRR(m.minRR);
  }
  const activeMode = (Object.keys(MODES) as (keyof typeof MODES)[]).find((k) => {
    const m = MODES[k];
    return m.tf === tf && m.mode === mode && m.minScore === minScore && m.minRR === minRR && (m.mode === "close" || m.everySec === everySec);
  });

  function toggleSound() {
    const on = !sound;
    setSound(on);
    if (on) {
      beep();
      if (typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
    }
  }

  const sig = data?.signal;
  const dir = sig?.direction ?? "WAIT";
  const theme =
    dir === "BUY"
      ? { box: "border-green-500/50 bg-gradient-to-br from-green-500/20 to-green-950/10", text: "text-green-400", hex: "#22c55e", icon: "▲" }
      : dir === "SELL"
      ? { box: "border-red-500/50 bg-gradient-to-br from-red-500/20 to-red-950/10", text: "text-red-400", hex: "#ef4444", icon: "▼" }
      : { box: "border-neutral-700 bg-neutral-900/60", text: "text-neutral-400", hex: "#737373", icon: "◆" };
  const sel = "rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-sm outline-none focus:border-neutral-500";
  const fl = data?.flow;
  const maxAbs = fl ? Math.max(1e-9, ...fl.bars.map((x) => Math.abs(x))) : 1;
  const tag = (s: "bull" | "bear" | null) => (s === "bull" ? "text-green-400" : s === "bear" ? "text-red-400" : "text-neutral-500");

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-xl font-semibold">SNR Live</h1>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${running ? "border-green-700 text-green-400" : "border-neutral-700 text-neutral-400"}`}>
          <span className="relative flex h-2 w-2">
            {running && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-75" />}
            <span className={`relative inline-flex h-2 w-2 rounded-full ${running ? "bg-green-500" : "bg-neutral-500"}`} />
          </span>
          {running ? (loading ? "កំពុងវិភាគ" : "LIVE") : "ផ្អាក"}
        </span>
        {data && <span className="text-xs text-neutral-500">{data.source}</span>}
      </div>

      <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
        {CLOCKS.map((c) => {
          const rem = now ? c.s - (Math.floor(now / 1000) % c.s) : 0;
          const pct = now ? ((c.s - rem) / c.s) * 100 : 0;
          const hot = now > 0 && rem <= 10;
          const active = c.k === tf;
          return (
            <div key={c.k} className={`rounded-lg border p-2 text-center ${active ? "border-blue-500 bg-blue-500/10" : "border-neutral-800 bg-neutral-900/50"}`}>
              <div className={`text-[11px] font-medium ${active ? "text-blue-400" : "text-neutral-400"}`}>{c.l}</div>
              <div className={`font-mono text-sm tabular-nums ${hot ? "animate-pulse text-amber-400" : ""}`}>{now ? cd(rem) : "--:--"}</div>
              <div className="mt-1 h-1 overflow-hidden rounded bg-neutral-800">
                <div className={`h-1 rounded ${hot ? "bg-amber-400" : active ? "bg-blue-500" : "bg-neutral-600"}`} style={{ width: `${pct}%`, transition: "width 1s linear" }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="-mt-2 text-[11px] text-neutral-500">ម៉ោងរហូត candle បិទ (UTC)</div>

      <div className="flex flex-wrap items-center gap-2">
        {(Object.keys(MODES) as (keyof typeof MODES)[]).map((k) => (
          <button
            key={k}
            onClick={() => applyMode(k)}
            className={`rounded-lg border px-3 py-1.5 text-left text-sm transition-colors ${activeMode === k ? "border-amber-500 bg-amber-500/15 text-amber-300" : "border-neutral-700 bg-neutral-900 hover:border-neutral-500"}`}
          >
            <div className="font-medium">{MODES[k].label}</div>
            <div className="text-[11px] text-neutral-400">{MODES[k].sub}</div>
          </button>
        ))}
        <span className="text-[11px] text-neutral-500">RR ≥ {minRR}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select className={sel} value={symbol} onChange={(e) => setSymbol(e.target.value)}>
          {SYMBOLS.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select className={sel} value={tf} onChange={(e) => setTf(e.target.value)}>
          {TFS.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select className={sel} value={mode} onChange={(e) => setMode(e.target.value as "interval" | "close")}>
          <option value="interval">វិភាគរាល់ X វិនាទី</option>
          <option value="close">វិភាគពេល candle បិទ</option>
        </select>
        {mode === "interval" && (
          <label className="flex items-center gap-1 text-sm">
            <select className={sel} value={everySec} onChange={(e) => setEverySec(+e.target.value)}>
              {EVERY.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            វិនាទី
          </label>
        )}
        <label className="flex items-center gap-1 text-sm">
          Min
          <input type="number" min={30} max={100} className={`${sel} w-16`} value={minScore} onChange={(e) => setMinScore(+e.target.value || 60)} />
        </label>
        <button onClick={() => setRunning(!running)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${running ? "bg-amber-600 hover:bg-amber-500" : "bg-green-600 hover:bg-green-500"}`}>
          {running ? "ផ្អាក" : "ចាប់ផ្តើម"}
        </button>
        <button onClick={toggleSound} className={`rounded-lg px-3 py-1.5 text-sm ${sound ? "bg-blue-600" : "bg-neutral-800"}`}>
          {sound ? "🔔 បើក" : "🔕 បិទ"}
        </button>
        <span className="ml-auto text-xs text-neutral-400">
          {running ? (loading ? "កំពុងវិភាគ..." : `វិភាគបន្ទាប់ក្នុង ${cd(left)}`) : ""}
        </span>
      </div>

      {err && <div className="rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-300">{err}</div>}
      {data?.note && <div className="rounded-lg border border-amber-800/60 bg-amber-950/30 p-2.5 text-xs text-amber-300">{data.note}</div>}

      {data && sig && (
        <div className="grid gap-4 md:grid-cols-5">
          <div className={`space-y-4 rounded-xl border p-5 transition-all duration-500 md:col-span-3 ${theme.box} ${flash ? "ring-4 ring-white/40 animate-pulse" : ""}`}>
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className={`flex items-center gap-3 text-5xl font-black tracking-tight ${theme.text}`}>
                  <span className={dir !== "WAIT" ? "animate-bounce" : ""}>{theme.icon}</span>
                  {dir}
                </div>
                <div className="mt-1 text-xs text-neutral-400">{data.symbol} · {data.tf} · HTF {data.htf}</div>
              </div>
              <div
                className="relative h-24 w-24 shrink-0 rounded-full"
                style={{ background: `conic-gradient(${theme.hex} ${Math.min(100, data.score) * 3.6}deg, #262626 0deg)`, transition: "all .6s" }}
              >
                <div className="absolute inset-2 flex flex-col items-center justify-center rounded-full bg-neutral-950">
                  <div className="text-2xl font-bold">{data.score}</div>
                  <div className="text-[10px] text-neutral-400">min {data.minScore}</div>
                </div>
              </div>
            </div>

            {dir !== "WAIT" ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  ["Entry", fmt(sig.entry), ""],
                  ["SL", fmt(sig.sl), "text-red-400"],
                  ["TP1", fmt(sig.tp1), "text-green-400"],
                  ["TP2", fmt(sig.tp2), "text-green-400"],
                ].map(([k, v, c]) => (
                  <div key={k} className="rounded-lg bg-black/30 p-2.5">
                    <div className="text-[11px] text-neutral-400">{k}</div>
                    <div className={`font-mono text-base font-semibold ${c}`}>{v}</div>
                  </div>
                ))}
                <div className="col-span-2 rounded-lg bg-black/30 p-2.5 sm:col-span-4">
                  <span className="text-[11px] text-neutral-400">Risk:Reward </span>
                  <span className="font-semibold">1 : {sig.rr}</span>
                </div>
              </div>
            ) : null}
            <div className="text-sm text-neutral-300">{sig.reason}</div>
            <div className="flex justify-between text-[11px] text-neutral-500">
              <span>candle {data.candleTime} UTC</span>
              <span>ធ្វើបច្ចុប្បន្នភាព {new Date(data.at).toLocaleTimeString()}</span>
            </div>
          </div>

          <div className="space-y-1 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4 text-sm md:col-span-2">
            <div className="mb-2 text-xs font-medium text-neutral-400">កម្រិតតម្លៃ</div>
            {[...data.levels.resistance].reverse().map((l, i) => (
              <div key={`r${i}`} className="flex items-center justify-between rounded-md bg-red-500/10 px-2.5 py-1.5">
                <span className="text-red-400">R</span>
                <span className="font-mono">{fmt(l.p)}</span>
                <span className="text-[11px] text-neutral-400">{l.touches}x{l.flip ? " flip" : ""}</span>
              </div>
            ))}
            <div className={`my-1 flex items-center justify-between rounded-md border px-2.5 py-2 transition-colors duration-500 ${tick === "up" ? "border-green-400 bg-green-500/20" : tick === "down" ? "border-red-400 bg-red-500/20" : "border-blue-500 bg-blue-500/10"}`}>
              <span className="text-blue-400">តម្លៃ</span>
              <span className="font-mono text-base font-bold">{tick === "up" ? "▲ " : tick === "down" ? "▼ " : ""}{fmt(data.price)}</span>
              <span className="text-[11px] text-neutral-400">ATR {fmt(data.atr)}</span>
            </div>
            {data.levels.support.map((l, i) => (
              <div key={`s${i}`} className="flex items-center justify-between rounded-md bg-green-500/10 px-2.5 py-1.5">
                <span className="text-green-400">S</span>
                <span className="font-mono">{fmt(l.p)}</span>
                <span className="text-[11px] text-neutral-400">{l.touches}x{l.flip ? " flip" : ""}</span>
              </div>
            ))}
          </div>

          {/* ICT + SNR model entry */}
          <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4 md:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-neutral-400">ICT + SNR Model Entry</span>
              {data.ict?.range && (
                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] ${data.ict.range.pd === "discount" ? "border-green-700 text-green-400" : "border-red-700 text-red-400"}`}>
                  {data.ict.range.pd === "discount" ? "Discount (ទិញ)" : "Premium (លក់)"} · EQ {fmt(data.ict.range.eq)}
                </span>
              )}
            </div>
            {data.ict ? (
              <>
                <div className="space-y-2">
                  {data.ict.setups.map((st, i) => (
                    <div key={i} className={`rounded-lg border p-3 text-sm ${st.side === "BUY" ? "border-green-800/60 bg-green-500/5" : "border-red-800/60 bg-red-500/5"}`}>
                      <div className="flex items-center justify-between">
                        <b className={st.side === "BUY" ? "text-green-400" : "text-red-400"}>
                          {st.side} · {st.type}{st.inZone ? " · ក្នុង zone" : ""}
                        </b>
                        <span className="font-mono text-xs">Score {st.score}</span>
                      </div>
                      <div className="mt-1 grid grid-cols-3 gap-2 font-mono text-xs">
                        <span>Entry {fmt(st.entry)}</span>
                        <span className="text-red-400">SL {fmt(st.sl)}</span>
                        <span className="text-green-400">TP1 {fmt(st.tp1)}</span>
                      </div>
                      <div className="mt-1 text-[11px] text-neutral-400">{st.factors.length ? st.factors.join(" · ") : "គ្មាន confluence បន្ថែម"}</div>
                    </div>
                  ))}
                  {data.ict.setups.length === 0 && <div className="text-xs text-neutral-500">មិនមាន setup ជិតតម្លៃ</div>}
                </div>
                <div className="flex flex-wrap gap-2 text-[11px]">
                  {data.ict.cisd.map((c, i) => (
                    <span key={`c${i}`} className="rounded-full border border-neutral-700 px-2.5 py-1">
                      <b className={c.side === "BUY" ? "text-green-400" : "text-red-400"}>{c.side} CISD</b> @ {fmt(c.level)} · {c.barsAgo} candle
                    </span>
                  ))}
                  {data.ict.sweeps.map((w, i) => (
                    <span key={`w${i}`} className="rounded-full border border-neutral-700 px-2.5 py-1">
                      <b className={w.side === "BUY" ? "text-green-400" : "text-red-400"}>Sweep → {w.side}</b> @ {fmt(w.level)} · {w.barsAgo} candle
                    </span>
                  ))}
                  {data.ict.keyLevels.map((k, i) => (
                    <span key={`k${i}`} className="rounded-full border border-neutral-700 px-2.5 py-1">
                      <b className={k.side === "BUY" ? "text-green-400" : "text-red-400"}>{k.label}</b> {fmt(k.lo)} – {fmt(k.hi)}
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <div className="text-sm text-neutral-500">គ្មានទិន្នន័យគ្រប់គ្រាន់</div>
            )}
          </div>

          {/* Patterns: RBS / SBR / QM / Trend line */}
          <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4 md:col-span-5">
            <div className="text-xs font-medium text-neutral-400">RBS · SBR · QM · Trend line</div>
            {data.patterns ? (
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-1.5">
                  <div className="text-[11px] text-neutral-500">RBS / SBR (level ប្តូរតួនាទី)</div>
                  {data.patterns.flips.map((f, i) => (
                    <div key={i} className={`rounded-md px-2.5 py-1.5 text-sm ${f.kind === "RBS" ? "bg-green-500/10" : "bg-red-500/10"}`}>
                      <div className="flex items-center justify-between">
                        <b className={f.kind === "RBS" ? "text-green-400" : "text-red-400"}>{f.kind}</b>
                        <span className="font-mono">{fmt(f.p)}</span>
                        <span className="text-[11px] text-neutral-400">{f.touches}x</span>
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        {f.retested ? "retest រួច" : "រង់ចាំ retest"} · {f.barsAgo} candle មុន
                      </div>
                    </div>
                  ))}
                  {data.patterns.flips.length === 0 && <div className="text-xs text-neutral-500">មិនមាន</div>}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] text-neutral-500">QM (Quasimodo)</div>
                  {data.patterns.qm.map((q, i) => (
                    <div key={i} className={`rounded-md px-2.5 py-1.5 text-sm ${q.side === "BUY" ? "bg-green-500/10" : "bg-red-500/10"}`}>
                      <div className="flex items-center justify-between">
                        <b className={q.side === "BUY" ? "text-green-400" : "text-red-400"}>{q.side} QM</b>
                        <span className="font-mono">{fmt(q.p)}</span>
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        Head {fmt(q.head)} · {q.status === "tested" ? "តម្លៃបានត្រឡប់មកប៉ះ" : "រង់ចាំតម្លៃត្រឡប់មក"}
                      </div>
                    </div>
                  ))}
                  {data.patterns.qm.length === 0 && <div className="text-xs text-neutral-500">មិនមាន</div>}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] text-neutral-500">Trend line</div>
                  {data.patterns.trends.map((t, i) => (
                    <div key={i} className={`rounded-md px-2.5 py-1.5 text-sm ${t.dir === "UP" ? "bg-green-500/10" : "bg-red-500/10"}`}>
                      <div className="flex items-center justify-between">
                        <b className={t.dir === "UP" ? "text-green-400" : "text-red-400"}>{t.dir === "UP" ? "Uptrend (S)" : "Downtrend (R)"}</b>
                        <span className="font-mono">{fmt(t.now)}</span>
                        <span className="text-[11px] text-neutral-400">{t.touches}x</span>
                      </div>
                    </div>
                  ))}
                  {data.patterns.trends.length === 0 && <div className="text-xs text-neutral-500">មិនមាន trend line ច្បាស់</div>}
                </div>
              </div>
            ) : (
              <div className="text-sm text-neutral-500">គ្មានទិន្នន័យ</div>
            )}
          </div>

          {/* Order Flow */}
          <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4 md:col-span-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-neutral-400">Order Flow (ទីផ្សារទិញ/លក់ផ្ទាល់)</span>
              {fl && <span className="text-[11px] text-neutral-500">{fl.source}</span>}
            </div>
            {fl ? (
              <>
                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="text-green-400">អ្នកទិញ {fl.buyPct}%</span>
                    <span className="text-neutral-500">20 candle</span>
                    <span className="text-red-400">អ្នកលក់ {100 - fl.buyPct}%</span>
                  </div>
                  <div className="flex h-3 overflow-hidden rounded bg-red-500/70">
                    <div className="bg-green-500 transition-all duration-700" style={{ width: `${fl.buyPct}%` }} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg bg-black/30 p-2.5">
                    <div className="text-[11px] text-neutral-400">Delta candle ផ្ទាល់</div>
                    <div className={`font-mono text-base font-semibold ${fl.curDelta >= 0 ? "text-green-400" : "text-red-400"}`}>{fl.curDelta >= 0 ? "+" : ""}{num(fl.curDelta)}</div>
                  </div>
                  <div className="rounded-lg bg-black/30 p-2.5">
                    <div className="text-[11px] text-neutral-400">CVD 10 candle</div>
                    <div className={`font-mono text-base font-semibold ${fl.cvd10 >= 0 ? "text-green-400" : "text-red-400"}`}>{fl.cvd10 >= 0 ? "+" : ""}{num(fl.cvd10)}</div>
                  </div>
                  <div className="rounded-lg bg-black/30 p-2.5">
                    <div className="text-[11px] text-neutral-400">ទិញក្នុង candle ផ្ទាល់</div>
                    <div className="font-mono text-base font-semibold">{fl.curBuyPct}%</div>
                  </div>
                  <div className="rounded-lg bg-black/30 p-2.5">
                    <div className="text-[11px] text-neutral-400">Volume ធៀបមធ្យម</div>
                    <div className={`font-mono text-base font-semibold ${fl.volRatio >= 1.5 ? "text-amber-400" : ""}`}>{fl.volRatio.toFixed(2)}x</div>
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-[11px] text-neutral-500">Delta 30 candle ចុងក្រោយ (បៃតង=ទិញ, ក្រហម=លក់)</div>
                  <div className="flex h-20 items-stretch gap-px">
                    {fl.bars.map((d, i) => {
                      const h = Math.max(3, (Math.abs(d) / maxAbs) * 100);
                      return (
                        <div key={i} className="flex flex-1 flex-col">
                          <div className="flex flex-1 items-end">{d >= 0 && <div className="w-full rounded-sm bg-green-500" style={{ height: `${h}%`, opacity: i === fl.bars.length - 1 ? 1 : 0.75 }} />}</div>
                          <div className="flex flex-1 items-start">{d < 0 && <div className="w-full rounded-sm bg-red-500" style={{ height: `${h}%`, opacity: i === fl.bars.length - 1 ? 1 : 0.75 }} />}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="rounded-full border border-neutral-700 px-2.5 py-1">
                    Absorption: <b className={tag(fl.absorption)}>{fl.absorption === "bull" ? "អ្នកទិញស្រូបយក (bull)" : fl.absorption === "bear" ? "អ្នកលក់ស្រូបយក (bear)" : "មិនមាន"}</b>
                  </span>
                  <span className="rounded-full border border-neutral-700 px-2.5 py-1">
                    CVD divergence: <b className={tag(fl.divergence)}>{fl.divergence === "bull" ? "bull" : fl.divergence === "bear" ? "bear" : "មិនមាន"}</b>
                  </span>
                </div>
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-neutral-700 p-4 text-sm text-neutral-500">
                គូនេះគ្មាន volume ពិត។ Order Flow មានតែ <b>XAU/USD, BTC/USD, ETH/USD</b> (ទិន្នន័យពី Binance)។
              </div>
            )}
          </div>

          <div className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4 md:col-span-5">
            <div className="text-xs font-medium text-neutral-400">ហេតុផលនៃពិន្ទុ</div>
            {data.parts.map((p, i) => (
              <div key={i}>
                <div className="flex justify-between text-xs">
                  <span>{p.name} <b className={tag(p.side)}>{p.side ?? "neutral"}</b></span>
                  <span className="text-neutral-400">{p.pts}/{p.max}</span>
                </div>
                <div className="my-1 h-1.5 rounded bg-neutral-800">
                  <div className={`h-1.5 rounded ${p.side === "bull" ? "bg-green-500" : p.side === "bear" ? "bg-red-500" : "bg-neutral-600"}`} style={{ width: `${p.max ? (p.pts / p.max) * 100 : 0}%`, transition: "width .6s" }} />
                </div>
                <div className="text-[11px] text-neutral-500">{p.note}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-neutral-800 p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-sm font-medium">ប្រវត្តិ signal</span>
          {hist.length > 0 && (
            <button className="text-xs text-neutral-400 underline" onClick={() => { setHist([]); try { localStorage.removeItem("snr-history"); } catch {} }}>
              សម្អាត
            </button>
          )}
        </div>
        {hist.length === 0 ? <div className="text-sm text-neutral-500">មិនទាន់មាន</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-neutral-400"><tr><th className="py-1">ពេល</th><th>គូ</th><th>TF</th><th>ទិស</th><th>Entry</th><th>SL</th><th>TP1</th><th>Score</th></tr></thead>
              <tbody>
                {hist.map((h, i) => (
                  <tr key={i} className="border-t border-neutral-800">
                    <td className="py-1">{new Date(h.at).toLocaleTimeString()}</td>
                    <td>{h.symbol}</td><td>{h.tf}</td>
                    <td className={h.direction === "BUY" ? "text-green-400" : h.direction === "SELL" ? "text-red-400" : ""}>{h.direction}</td>
                    <td>{fmt(h.entry)}</td><td>{fmt(h.sl)}</td><td>{fmt(h.tp1)}</td><td>{h.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-neutral-500">សម្រាប់ការសិក្សា មិនមែនជាដំបូន្មានហិរញ្ញវត្ថុទេ។ សូម backtest/demo មុនប្រើពិត។</p>
    </div>
  );
}
