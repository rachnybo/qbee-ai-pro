import { NextResponse } from "next/server";
import { gate } from "@/lib/gate";
import type { C } from "@/lib/confluence";
import { scanTf } from "@/lib/patterns";

export const maxDuration = 30;

const ORDER = ["1min", "5min", "15min", "30min", "1h", "4h"];
const TF_SEC: Record<string, number> = { "1min": 60, "5min": 300, "15min": 900, "30min": 1800, "1h": 3600, "4h": 14400 };
const BIN: Record<string, { fut: string; spot: string }> = {
  "XAU/USD": { fut: "XAUUSDT", spot: "PAXGUSDT" },
  "BTC/USD": { fut: "BTCUSDT", spot: "BTCUSDT" },
  "ETH/USD": { fut: "ETHUSDT", spot: "ETHUSDT" },
};
const BIN_TF: Record<string, string> = { "1min": "1m", "5min": "5m", "15min": "15m", "30min": "30m", "1h": "1h", "4h": "4h" };

const cache = new Map<string, { at: number; v: any }>();
async function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.v as T;
  try {
    const v = await fn();
    cache.set(key, { at: Date.now(), v });
    return v;
  } catch (e) {
    if (hit) return hit.v as T;
    throw e;
  }
}

async function binanceBars(symbol: string, tf: string, limit: number): Promise<C[]> {
  const m = BIN[symbol], iv = BIN_TF[tf];
  const q = (s: string) => `symbol=${s}&interval=${iv}&limit=${limit}`;
  const urls = [
    `https://fapi.binance.com/fapi/v1/klines?${q(m.fut)}`,
    `https://data-api.binance.vision/api/v3/klines?${q(m.spot)}`,
  ];
  let lastErr: any;
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      const j = await res.json();
      if (!Array.isArray(j)) throw new Error(j?.msg || `HTTP ${res.status}`);
      return (j as any[][]).map((k) => ({ t: new Date(k[0]).toISOString().slice(0, 16).replace("T", " "), o: +k[1], h: +k[2], l: +k[3], c: +k[4] }));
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

export async function GET(req: Request) {
  const g = gate(req);
  if (g) return g;
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol") || "XAU/USD";
  const minScore = Number(u.searchParams.get("minScore") || 55);
  const wanted = (u.searchParams.get("tfs") || ORDER.join(",")).split(",");
  const tfs = ORDER.filter((t) => wanted.includes(t));
  if (!tfs.length) return NextResponse.json({ error: "no timeframe" }, { status: 400 });

  const useBin = !!BIN[symbol];
  let fell = false;

  async function load(tf: string): Promise<C[]> {
    if (useBin) {
      try {
        return await cached(`b|${symbol}|${tf}`, TF_SEC[tf] <= 900 ? 5000 : 20000, () => binanceBars(symbol, tf, 260));
      } catch {
        fell = true;
      }
    }
    return cached(`t|${symbol}|${tf}`, Math.max(TF_SEC[tf] * 1000, 120000), () => twelveCandles(symbol, tf, 260));
  }

  const settled = await Promise.allSettled(tfs.map((t) => load(t)));
  const data: Record<string, C[]> = {};
  const errors: Record<string, string> = {};
  tfs.forEach((t, i) => {
    const s = settled[i];
    if (s.status === "fulfilled" && s.value.length > 60) data[t] = s.value;
    else errors[t] = s.status === "rejected" ? String((s.reason as any)?.message || s.reason) : "ទិន្នន័យតិចពេក";
  });

  if (!Object.keys(data).length) {
    return NextResponse.json({ error: Object.values(errors)[0] || "no data" }, { status: 502 });
  }

  const nowD = new Date();
  const results = tfs.map((t) => {
    if (!data[t]) return { tf: t, error: errors[t] || "error" };
    const htfName = tfs.slice(tfs.indexOf(t) + 1).find((x) => data[x]);
    return { ...scanTf(t, data[t], htfName ? data[htfName] : null, htfName || t, minScore, nowD), error: null };
  });

  const source = useBin && !fell ? "Binance" : "Twelvedata";
  let note = "";
  if (useBin && fell) note = "Binance ទាញមិនបាន (ISP/network) ប្រើ Twelvedata (អាចអស់ credit ឬយឺត)";
  else if (!useBin) note = "Forex ប្រើ Twelvedata (credit មានកំណត់) ណែនាំជ្រើសតែ TF ដែលត្រូវការ";

  return NextResponse.json({ symbol, source, note, results, at: nowD.toISOString() });
}
