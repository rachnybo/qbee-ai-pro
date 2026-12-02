import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { gate } from "@/lib/gate";
import {
  detect, flowSummary, confluence, sessionInfo, roundLevels, nf,
  type C, type Concepts, type Det, type FRow, type Zone, type Flow,
} from "@/lib/smc";

export const maxDuration = 120;

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = process.env.ANALYZE_MODEL || "claude-opus-5-5";
const FALLBACK = "claude-sonnet-5-5";

// entry timeframe -> [bias, context, entry]
const LADDER: Record<string, { tfs: [string, string, string]; names: [string, string, string]; bin: string }> = {
  "1min": { tfs: ["15min", "5min", "1min"], names: ["M15 (bias)", "M5 (context)", "M1 (entry)"], bin: "1m" },
  "5min": { tfs: ["1h", "15min", "5min"], names: ["H1 (bias)", "M15 (context)", "M5 (entry)"], bin: "5m" },
  "15min": { tfs: ["4h", "1h", "15min"], names: ["H4 (bias)", "H1 (context)", "M15 (entry)"], bin: "15m" },
  "30min": { tfs: ["4h", "1h", "30min"], names: ["H4 (bias)", "H1 (context)", "M30 (entry)"], bin: "30m" },
  "1h": { tfs: ["1day", "4h", "1h"], names: ["D1 (bias)", "H4 (context)", "H1 (entry)"], bin: "1h" },
  "4h": { tfs: ["1week", "1day", "4h"], names: ["W1 (bias)", "D1 (context)", "H4 (entry)"], bin: "4h" },
  "1day": { tfs: ["1month", "1week", "1day"], names: ["MN (bias)", "W1 (context)", "D1 (entry)"], bin: "1d" },
};
const BIN: Record<string, string> = { "XAU/USD": "PAXGUSDT", "BTC/USD": "BTCUSDT", "ETH/USD": "ETHUSDT" };

async function getCandles(symbol: string, interval: string, size: number): Promise<C[]> {
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=${interval}&outputsize=${size}&timezone=UTC&apikey=${process.env.TWELVEDATA_API_KEY}`;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20000) });
  const json = await res.json();
  if (json.status === "error") throw new Error(`${interval}: ${json.message}`);
  return (json.values as any[]).reverse().map((v) => ({ t: String(v.datetime), o: +v.open, h: +v.high, l: +v.low, c: +v.close }));
}

async function getFlow(symbol: string, bin: string): Promise<Flow | null> {
  const bs = BIN[symbol];
  if (!bs) return null;
  try {
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${bs}&interval=${bin}&limit=100`, { cache: "no-store", signal: AbortSignal.timeout(7000) });
    const j = await res.json();
    if (!Array.isArray(j)) return null;
    const rows: FRow[] = j.map((k: any[]) => ({
      t: new Date(k[0]).toISOString().slice(0, 16).replace("T", " "),
      o: +k[1], h: +k[2], l: +k[3], c: +k[4], vol: +k[5], buy: +k[9],
    }));
    return flowSummary(rows.slice(0, -1));
  } catch {
    return null;
  }
}

async function getCalendar(): Promise<string | null> {
  try {
    const res = await fetch("https://nfs.faireconomy.media/ff_calendar_thisweek.json", { cache: "no-store", signal: AbortSignal.timeout(7000) });
    const j = await res.json();
    if (!Array.isArray(j)) return null;
    const now = Date.now();
    const ev = (j as any[])
      .filter((e) => e.impact === "High" && ["USD", "EUR", "GBP", "JPY"].includes(e.country))
      .map((e) => ({ ...e, ms: Date.parse(e.date) - now }))
      .filter((e) => e.ms > -3 * 3600e3 && e.ms < 36 * 3600e3)
      .sort((a, b) => a.ms - b.ms)
      .slice(0, 8);
    if (!ev.length) return "No high-impact USD/EUR/GBP/JPY events within the next 36 hours.";
    return ev.map((e) => {
      const m = Math.round(e.ms / 60000);
      return `${e.country} ${e.title}: ${m >= 0 ? `in ${m} min` : `${-m} min ago`} (forecast ${e.forecast || "-"}, previous ${e.previous || "-"})`;
    }).join("\n");
  } catch {
    return null;
  }
}

const zoneTxt = (z: Zone) =>
  `${z.kind} ${z.dir} ${nf(z.lo)}-${nf(z.hi)} (${z.t}, ${z.kind === "FVG" ? `filled ${(z.filled * 100).toFixed(0)}%` : `tested ${z.tested}x`})`;

function detText(name: string, d: Det, sel: Concepts, withRound: boolean) {
  const L = [`### ${name}`, `Price ${nf(d.price)} | ATR14 ${nf(d.atr)} | swing-structure trend: ${d.trend}`];
  if (sel.ict || sel.smc) L.push(`Recent BOS/CHoCH: ${d.events.slice(-4).map((e) => `${e.type} ${e.dir} @${nf(e.level)} (${e.t})`).join("; ") || "none"}`);
  if (sel.ict) {
    L.push(`Premium/discount of the last 50 candles: range ${nf(d.pd.lo)} - ${nf(d.pd.hi)}, equilibrium ${nf(d.pd.eq)}, price is in ${d.pd.zone} (${(d.pd.pos * 100).toFixed(0)}% of range). OTE buy zone ${nf(d.pd.oteBuy[0])}-${nf(d.pd.oteBuy[1])}, OTE sell zone ${nf(d.pd.oteSell[0])}-${nf(d.pd.oteSell[1])}.`);
    L.push(`Unfilled FVGs: ${d.fvgs.map(zoneTxt).join("; ") || "none"}`);
    L.push(`Liquidity pools: equal highs ${d.liq.eqHighs.map((x) => `${nf(x.p)}x${x.n}`).join(", ") || "none"}; equal lows ${d.liq.eqLows.map((x) => `${nf(x.p)}x${x.n}`).join(", ") || "none"}`);
  }
  if (sel.ict || sel.smc) L.push(`Recent liquidity sweeps: ${d.liq.sweeps.map((s) => `${s.side}-side @${nf(s.level)} (${s.t})`).join("; ") || "none"}`);
  if (sel.smc) L.push(`Unbroken order blocks: ${d.obs.map(zoneTxt).join("; ") || "none"}`);
  if (sel.snr) {
    L.push(`Support (touches): ${d.sr.support.map((g) => `${nf(g.p)}x${g.n}`).join(", ") || "none"}; Resistance (touches): ${d.sr.resistance.map((g) => `${nf(g.p)}x${g.n}`).join(", ") || "none"}`);
    if (withRound) {
      const r = roundLevels(d.price);
      L.push(`Round numbers: above ${r.above.map(nf).join(", ")}; below ${r.below.map(nf).join(", ")}`);
    }
  }
  return L.join("\n");
}

function systemPrompt(sel: Concepts) {
  const parts = [
    "You are a disciplined senior trader. The user selected which concepts you may use. Use ONLY the selected concepts below and do not mention or rely on unselected ones. You receive pre-computed detector output for three timeframes (bias, context, entry) plus raw candles; trust the detector numbers and never invent levels.",
  ];
  if (sel.ict) parts.push("ICT: top-down bias; premium/discount and OTE; liquidity raids (equal highs/lows, previous day high/low); FVG and order blocks as PD arrays; kill-zone timing. Typical model: liquidity sweep, then displacement, then entry on the FVG/OB retest.");
  if (sel.smc) parts.push("SMC: structure (BOS/CHoCH), inducement/liquidity sweeps, fresh order blocks (supply/demand), mitigation. A CHoCH against the bias needs confirmation before trusting it.");
  if (sel.snr) parts.push("SNR: support/resistance zones with touch counts, role reversal after a break, round numbers. Enter on a reaction at a level; take profit before the next opposing level.");
  if (sel.flow) parts.push("ORDER FLOW: delta, CVD, absorption/imbalance flags and the volume profile (POC/value area). Flow must agree with the trade direction; disagreement lowers confidence or means NO TRADE. If no flow data is provided, say so and do not invent any.");
  parts.push(
    "Rules: entry on a LIMIT at a zone (OB/FVG/level) unless the trigger candle has already closed and price is still near the entry (then MARKET). SL beyond the structure that invalidates the idea, at least 0.5 x ATR of the entry timeframe away. TP1 = nearest opposing liquidity/level, TP2 = the next one. Minimum RR to TP1 is 1.5, otherwise NO TRADE. If the selected concepts disagree with each other, or bias and entry trigger conflict, answer NO TRADE and say what to wait for. A High-impact news event within 30 minutes means newsRisk avoid; within 2 hours caution. Confidence 40-60 for ordinary setups, above 70 only when every selected concept agrees, never above 85. The last candle of each timeframe may still be forming.",
    'Return ONLY valid JSON, no markdown: {"bias":"bullish|bearish|neutral","setup":"short name","entryModel":"which model/concepts the entry is based on","direction":"BUY|SELL|NO TRADE","entryType":"LIMIT|MARKET","entry":number,"sl":number,"tp1":number,"tp2":number,"rr":number,"confidence":number,"waitFor":"what must happen before entering (empty if nothing)","invalidation":"text","reasoning":["point","point","point","point"],"scenarios":{"bullish":"text","bearish":"text"},"newsRisk":"none|caution|avoid","newsNote":"text","keyLevels":{"support":[numbers],"resistance":[numbers]}}',
    "Write every text field in Khmer. Keep numbers and terms such as BOS, CHoCH, FVG, OB, OTE, LIMIT, SNR in English."
  );
  return parts.join("\n");
}

function validate(a: any, price: number, atr: number | null) {
  const w: string[] = Array.isArray(a.warnings) ? a.warnings : [];
  const num = (x: any) => typeof x === "number" && isFinite(x);
  if (a.direction === "BUY" || a.direction === "SELL") {
    const { entry, sl, tp1, tp2 } = a;
    const ok = [entry, sl, tp1, tp2].every(num) && (a.direction === "BUY" ? sl < entry && entry < tp1 && tp1 <= tp2 : sl > entry && entry > tp1 && tp1 >= tp2);
    if (!ok) {
      a.direction = "NO TRADE";
      w.push("លេខ Entry/SL/TP ដែល AI ផ្តល់មិនសមហេតុផលតាមទិស ដូច្នេះប្តូរទៅ NO TRADE");
    } else {
      const rr = Math.abs(tp1 - entry) / Math.abs(entry - sl);
      a.rr = +rr.toFixed(2);
      if (rr < 1.2) { a.direction = "NO TRADE"; w.push(`RR (${a.rr}) ទាបពេក ដូច្នេះមិនគួរ trade`); }
      if (atr && Math.abs(entry - price) > 3 * atr) w.push("Entry ឆ្ងាយពីតម្លៃបច្ចុប្បន្នលើស 3×ATR (ប្រហែលមិនប៉ះឆាប់ៗ)");
      if (atr && Math.abs(entry - sl) > 3 * atr) w.push("SL ធំជាង 3×ATR (ហានិភ័យខ្ពស់)");
    }
  }
  if (num(a.confidence)) a.confidence = Math.max(0, Math.min(85, Math.round(a.confidence)));
  a.warnings = w;
  return a;
}

async function callClaude(system: string, user: string) {
  const go = async (model: string) => {
    const params: any = { model, max_tokens: 16000, system, messages: [{ role: "user", content: user }], output_config: { effort: process.env.SIGNAL_EFFORT || process.env.ANALYZE_EFFORT || "high" } };
    const msg: any = await client.messages.create(params, { timeout: 100000 });
    return msg.content.map((b: any) => (b.type === "text" ? b.text : "")).join("");
  };
  try {
    return { text: await go(MODEL), model: MODEL };
  } catch (e) {
    if (MODEL === FALLBACK) throw e;
    return { text: await go(FALLBACK), model: FALLBACK };
  }
}

const evZone = (z: Zone) => ({ kind: z.kind, dir: z.dir, lo: z.lo, hi: z.hi, t: z.t, filled: z.filled, tested: z.tested });
const evDet = (name: string, tf: string, d: Det) => ({
  name, tf, price: d.price, atr: d.atr, trend: d.trend,
  events: d.events.slice(-3), fvgs: d.fvgs.slice(-3).map(evZone), obs: d.obs.slice(-3).map(evZone),
  sweeps: d.liq.sweeps, eqHighs: d.liq.eqHighs, eqLows: d.liq.eqLows,
  pd: { zone: d.pd.zone, pos: d.pd.pos, hi: d.pd.hi, lo: d.pd.lo, eq: d.pd.eq },
  support: d.sr.support, resistance: d.sr.resistance,
});

export async function POST(req: Request) {
  const g = gate(req);
  if (g) return g;
  const t0 = Date.now();
  try {
    const body = await req.json();
    const symbol: string = body.symbol || "XAU/USD";
    const entryTf: string = body.entryTf || "5min";
    const c = body.concepts || {};
    const sel: Concepts = { ict: !!c.ict, smc: !!c.smc, snr: !!c.snr, flow: !!c.flow };
    const lad = LADDER[entryTf];
    if (!lad) return NextResponse.json({ error: "Timeframe មិនគាំទ្រ" }, { status: 400 });
    if (!sel.ict && !sel.smc && !sel.snr && !sel.flow) return NextResponse.json({ error: "សូមជ្រើស concept យ៉ាងតិចមួយ" }, { status: 400 });

    const needDaily = (sel.ict || sel.snr) && !lad.tfs.includes("1day");
    const [sets, daily, flow, cal] = await Promise.all([
      Promise.all(lad.tfs.map((tf) => getCandles(symbol, tf, 220))),
      needDaily ? getCandles(symbol, "1day", 8).catch(() => null) : Promise.resolve(null),
      sel.flow ? getFlow(symbol, lad.bin) : Promise.resolve(null),
      getCalendar(),
    ]);
    sets.forEach((cs, i) => { if (cs.length < 25) throw new Error(`${lad.tfs[i]}: ទិន្នន័យតិចពេក (${cs.length} candle)`); });

    const closed = sets.map((cs) => cs.slice(0, -1));
    const [bias, ctx, ent] = closed.map((cs) => detect(cs));
    const price = sets[2][sets[2].length - 1].c;
    const sess = sessionInfo(new Date());

    const dayCs = lad.tfs.includes("1day") ? sets[lad.tfs.indexOf("1day")] : daily;
    const prevDay = dayCs && dayCs.length >= 2 ? dayCs[dayCs.length - 2] : null;

    const raw = (cs: C[], n: number) => cs.slice(-n).map((x) => `${x.t},${nf(x.o)},${nf(x.h)},${nf(x.l)},${nf(x.c)}`).join("\n");
    const chosen = [sel.ict && "ICT", sel.smc && "SMC", sel.snr && "SNR", sel.flow && "ORDER FLOW"].filter(Boolean).join(", ");
    const user = [
      `Symbol: ${symbol}\nEntry timeframe: ${lad.names[2]}\nSelected concepts: ${chosen}\nNow (UTC): ${new Date().toISOString()}\nSession: ${sess.name}${sess.kz ? " (inside an ICT kill zone)" : ""}\nCurrent price (entry TF, may still be forming): ${nf(price)}`,
      prevDay && (sel.ict || sel.snr) ? `Previous day high ${nf(prevDay.h)}, previous day low ${nf(prevDay.l)}, previous day close ${nf(prevDay.c)}` : "",
      detText(lad.names[0], bias, sel, false), detText(lad.names[1], ctx, sel, false), detText(lad.names[2], ent, sel, true),
      sel.flow ? `## ORDER FLOW (${BIN[symbol] || "n/a"})\n${flow ? flow.text : "Not available for this symbol."}` : "",
      `## HIGH-IMPACT NEWS (next 36h)\n${cal ?? "Calendar unavailable."}`,
      `## RAW CANDLES (time,open,high,low,close)\n${lad.names[0]}:\n${raw(sets[0], 25)}\n${lad.names[1]}:\n${raw(sets[1], 40)}\n${lad.names[2]}:\n${raw(sets[2], 60)}`,
    ].filter(Boolean).join("\n\n");

    const out = await callClaude(systemPrompt(sel), user);
    const m = out.text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error("AI មិនបានឆ្លើយជា JSON");
    const a = validate(JSON.parse(m[0]), price, ent.atr);

    // The code (not the AI) verifies every selected concept against the detector output.
    let conf: any = null;
    if (a.direction === "BUY" || a.direction === "SELL") {
      conf = confluence(a.direction, { entry: a.entry, sl: a.sl, tp1: a.tp1 }, { bias, ctx, ent }, flow, sess, sel);
      if (conf.total >= 3) {
        const score = conf.ok / conf.total;
        if (score < 0.5) {
          a.direction = "NO TRADE";
          a.warnings.push(`Confluence ទាប (${conf.ok}/${conf.total}) ដូច្នេះកូដបដិសេធ signal នេះ`);
        } else {
          a.confidence = Math.min(a.confidence, Math.round(30 + 55 * score));
        }
      } else {
        a.warnings.push("Concept ដែលបានជ្រើសមានកត្តាត្រួតពិនិត្យតិចពេក (តិចជាង 3) ដូច្នេះមិនអាចបញ្ជាក់ដោយកូដបានទេ");
      }
    }

    return NextResponse.json({
      symbol, entryTf, concepts: sel, analysis: a, confluence: conf,
      evidence: {
        det: [evDet(lad.names[0], lad.tfs[0], bias), evDet(lad.names[1], lad.tfs[1], ctx), evDet(lad.names[2], lad.tfs[2], ent)],
        session: sess, prevDay: prevDay ? { h: prevDay.h, l: prevDay.l, c: prevDay.c } : null,
        flow: flow ? { last10: flow.last10, buyPct: flow.buyPct, cvdUp: flow.cvdUp, flags: flow.flags, poc: flow.poc, vah: flow.vah, val: flow.val } : null,
        round: roundLevels(price),
      },
      meta: { model: out.model, seconds: Math.round((Date.now() - t0) / 100) / 10, price, news: !!cal, flow: !!flow, chain: lad.names },
      at: new Date().toISOString(),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
