import { NextResponse } from "next/server";
import { gate } from "@/lib/gate";
import { analyzePatterns } from "@/lib/snr-patterns";
import { analyzeIct } from "@/lib/ict-model";
import { runConfluence, snrLevels, atr, type C } from "@/lib/confluence";

export const maxDuration = 30;

const LADDER: Record<string, string> = { "1min": "15min", "5min": "1h", "15min": "4h", "1h": "1day", "4h": "1week" };
const TF_SEC: Record<string, number> = { "1min": 60, "5min": 300, "15min": 900, "1h": 3600, "4h": 14400, "1day": 86400, "1week": 604800 };
const BIN: Record<string, { fut: string; spot: string }> = {
  "XAU/USD": { fut: "XAUUSDT", spot: "PAXGUSDT" },
  "BTC/USD": { fut: "BTCUSDT", spot: "BTCUSDT" },
  "ETH/USD": { fut: "ETHUSDT", spot: "ETHUSDT" },
};
const BIN_TF: Record<string, string> = { "1min": "1m", "5min": "5m", "15min": "15m", "1h": "1h", "4h": "4h", "1day": "1d", "1week": "1w" };

type Bar = C & { vol: number; buy: number; delta: number };

const cache = new Map<string, { at: number; v: any }>();
async function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.v as T;
  try {
    const v = await fn();
    cache.set(key, { at: Date.now(), v });
    return v;
  } catch (e) {
    if (hit) return hit.v as T; // ប្រើទិន្នន័យចាស់បើ API បរាជ័យ
    throw e;
  }
}

async function binanceBars(symbol: string, tf: string, limit: number): Promise<{ bars: Bar[]; source: string }> {
  const m = BIN[symbol], iv = BIN_TF[tf];
  const q = (s: string) => `symbol=${s}&interval=${iv}&limit=${limit}`;
  const srcs = [
    { label: "Binance Futures", url: `https://fapi.binance.com/fapi/v1/klines?${q(m.fut)}` },
    { label: "Binance Spot", url: `https://data-api.binance.vision/api/v3/klines?${q(m.spot)}` },
  ];
  let lastErr: any;
  for (const s of srcs) {
    try {
      const res = await fetch(s.url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      const j = await res.json();
      if (!Array.isArray(j)) throw new Error(j?.msg || `HTTP ${res.status}`);
      const bars: Bar[] = (j as any[][]).map((k) => {
        const vol = +k[5], buy = +k[9];
        return { t: new Date(k[0]).toISOString().slice(0, 16).replace("T", " "), o: +k[1], h: +k[2], l: +k[3], c: +k[4], vol, buy, delta: buy - (vol - buy) };
      });
      return { bars, source: s.label };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

async function twelveCandles(symbol: string, interval: string, size: number): Promise<C[]> {
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(
    symbol
  )}&interval=${interval}&outputsize=${size}&timezone=UTC&apikey=${process.env.TWELVEDATA_API_KEY}`;
  const res = await fetch(url, { cache: "no-store" });
  const json = await res.json();
  if (json.status === "error") throw new Error(json.message);
  return (json.values as any[]).reverse().map((v) => ({ t: String(v.datetime), o: +v.open, h: +v.high, l: +v.low, c: +v.close }));
}

function flowStats(bars: Bar[], a: number, source: string) {
  const l20 = bars.slice(-20);
  const sumD = l20.reduce((s, b) => s + b.delta, 0);
  const sumV = l20.reduce((s, b) => s + b.vol, 0);
  const sumB = l20.reduce((s, b) => s + b.buy, 0);
  const buyPct = sumV > 0 ? Math.round((sumB / sumV) * 100) : 50;
  const cvd10 = bars.slice(-10).reduce((s, b) => s + b.delta, 0);
  const cur = bars[bars.length - 1];
  const prev = bars.slice(-21, -1);
  const avgV = prev.length ? prev.reduce((s, b) => s + b.vol, 0) / prev.length : 0;
  const curBuyPct = cur.vol > 0 ? Math.round((cur.buy / cur.vol) * 100) : 50;
  const volRatio = avgV > 0 ? cur.vol / avgV : 1;

  let absorption: "bull" | "bear" | null = null;
  for (const b of bars.slice(-4, -1)) {
    const strong = b.vol > 0 && Math.abs(b.delta) / b.vol >= 0.2;
    if (avgV > 0 && b.vol >= 1.5 * avgV && strong && Math.abs(b.c - b.o) <= 0.35 * a) absorption = b.delta < 0 ? "bull" : "bear";
  }
  let divergence: "bull" | "bear" | null = null;
  if (bars.length >= 12) {
    const chg = bars[bars.length - 1].c - bars[bars.length - 11].c;
    if (chg < -0.5 * a && cvd10 > 0) divergence = "bull";
    else if (chg > 0.5 * a && cvd10 < 0) divergence = "bear";
  }
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return {
    source, buyPct, sumD: r2(sumD), cvd10: r2(cvd10), curDelta: r2(cur.delta), curBuyPct, volRatio: r2(volRatio),
    absorption, divergence, bars: bars.slice(-30).map((b) => r2(b.delta)),
  };
}

export async function GET(req: Request) {
  const g = gate(req);
  if (g) return g;
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol") || "XAU/USD";
  const tf = u.searchParams.get("tf") || "5min";
  const minScore = Number(u.searchParams.get("minScore") || 60);
  const minRR = Math.max(1, Number(u.searchParams.get("minRR")) || 1.5);
  const htfTf = LADDER[tf];
  if (!htfTf) return NextResponse.json({ error: "bad tf" }, { status: 400 });

  try {
    let ent: C[] = [], htf: C[] = [];
    let bars: Bar[] | null = null;
    let source = "Twelvedata";
    let note = "";

    if (BIN[symbol]) {
      try {
        const [e, h] = await Promise.all([
          cached(`b|${symbol}|${tf}`, 4000, () => binanceBars(symbol, tf, 220)),
          cached(`b|${symbol}|${htfTf}`, 60000, () => binanceBars(symbol, htfTf, 220)),
        ]);
        ent = e.bars; htf = h.bars; bars = e.bars; source = e.source;
      } catch {
        note = "Binance ទាញមិនបាន (ISP/network) ប្រើ Twelvedata ហើយគ្មាន Order Flow";
      }
    }
    if (!bars) {
      const entTtl = Math.max(TF_SEC[tf] * 1000, 120000);
      [ent, htf] = await Promise.all([
        cached(`t|${symbol}|${tf}`, entTtl, () => twelveCandles(symbol, tf, 220)),
        cached(`t|${symbol}|${htfTf}`, 1200000, () => twelveCandles(symbol, htfTf, 220)),
      ]);
      if (!note && !BIN[symbol]) note = "Forex: គ្មាន volume ពិត ដូច្នេះគ្មាន Order Flow (មានតែ XAU, BTC, ETH)";
    }

    const price = ent[ent.length - 1].c;
    const a = atr(ent);
    const r = (x: number) => +x.toFixed(price >= 100 ? 2 : 5);
    const flow = bars ? flowStats(bars, a, source) : null;

    const conf = runConfluence({
      cs: [htf, ent, ent],
      price,
      concepts: { ICT: false, SMT: false, SNR: true, ORDERFLOW: !!flow },
      smt: [],
      flow: flow ? { buyPct: flow.buyPct, sumD: flow.sumD, cvd10: flow.cvd10 } : null,
      now: new Date(),
      minScore,
    });
    const s = snrLevels(ent, a, price);
    const pats = analyzePatterns(ent, a);

    let signal: any = { direction: "WAIT", entry: null, sl: null, tp1: null, tp2: null, rr: null, reason: "Score ទាប ឬ HTF/SNR/Flow មិនស្របគ្នា" };
    if (conf.direction === "BUY" && s.sup[0] && s.res[0]) {
      const entry = price, sl = s.sup[0].p - 0.5 * a, tp1 = s.res[0].p;
      const tp2 = s.res[1]?.p ?? tp1 + (tp1 - entry);
      const rr = (tp1 - entry) / (entry - sl);
      signal = rr >= minRR
        ? { direction: "BUY", entry: r(entry), sl: r(sl), tp1: r(tp1), tp2: r(tp2), rr: +rr.toFixed(2), reason: "HTF bullish + នៅជិត Support" }
        : { ...signal, reason: `RR ទាប (${rr.toFixed(2)})` };
    } else if (conf.direction === "SELL" && s.sup[0] && s.res[0]) {
      const entry = price, sl = s.res[0].p + 0.5 * a, tp1 = s.sup[0].p;
      const tp2 = s.sup[1]?.p ?? tp1 - (entry - tp1);
      const rr = (entry - tp1) / (sl - entry);
      signal = rr >= minRR
        ? { direction: "SELL", entry: r(entry), sl: r(sl), tp1: r(tp1), tp2: r(tp2), rr: +rr.toFixed(2), reason: "HTF bearish + នៅជិត Resistance" }
        : { ...signal, reason: `RR ទាប (${rr.toFixed(2)})` };
    }
    if (flow && signal.direction !== "WAIT") {
      const want = signal.direction === "BUY" ? "bull" : "bear";
      if (flow.absorption === want) signal.reason += " + Absorption បញ្ជាក់";
      if (flow.divergence === want) signal.reason += " + CVD divergence បញ្ជាក់";
    }

    return NextResponse.json({
      symbol, tf, htf: htfTf, price: r(price), atr: r(a), score: conf.score, minScore, signal,
      parts: conf.parts,
      levels: {
        support: s.sup.map((l) => ({ ...l, p: r(l.p) })),
        resistance: s.res.map((l) => ({ ...l, p: r(l.p) })),
      },
      flow, source, note, patterns: pats, ict: analyzeIct(ent, a, pats),
      candleTime: ent[ent.length - 1].t,
      at: new Date().toISOString(),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
