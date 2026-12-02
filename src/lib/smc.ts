// Deterministic concept detectors (ICT / SMC / SNR / Order Flow). Pure functions, no network.
export type C = { t: string; o: number; h: number; l: number; c: number };
export type Pt = { i: number; p: number; t: string };
export type Ev = { type: "BOS" | "CHoCH"; dir: "bull" | "bear"; level: number; i: number; t: string };
export type Zone = { kind: "FVG" | "OB"; dir: "bull" | "bear"; lo: number; hi: number; i: number; t: string; filled: number; tested: number };
export type Sweep = { side: "buy" | "sell"; level: number; i: number; t: string };

export const nf = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(2) : x.toFixed(5));

export function atrOf(cs: C[], p = 14): number {
  let out = 0;
  for (let i = 0; i < cs.length; i++) {
    const pc = i > 0 ? cs[i - 1].c : cs[i].c;
    const tr = Math.max(cs[i].h - cs[i].l, Math.abs(cs[i].h - pc), Math.abs(cs[i].l - pc));
    out = i === 0 ? tr : i < p ? (out * i + tr) / (i + 1) : (out * (p - 1) + tr) / p;
  }
  return out;
}

export function swings(cs: C[], L = 3) {
  const highs: Pt[] = [], lows: Pt[] = [];
  for (let i = L; i < cs.length - L; i++) {
    let isH = true, isL = true;
    for (let j = i - L; j <= i + L; j++) {
      if (j === i) continue;
      if (cs[j].h > cs[i].h) isH = false;
      if (cs[j].l < cs[i].l) isL = false;
    }
    if (isH) highs.push({ i, p: cs[i].h, t: cs[i].t });
    if (isL) lows.push({ i, p: cs[i].l, t: cs[i].t });
  }
  return { highs, lows };
}

export function structure(cs: C[], L = 3) {
  let sh: { p: number; broken: boolean } | null = null;
  let sl: { p: number; broken: boolean } | null = null;
  let trend: "bull" | "bear" | "range" = "range";
  const events: Ev[] = [];
  for (let t = 0; t < cs.length; t++) {
    const c = t - L;
    if (c >= L) {
      let isH = true, isL = true;
      for (let j = c - L; j <= c + L; j++) {
        if (j === c) continue;
        if (cs[j].h > cs[c].h) isH = false;
        if (cs[j].l < cs[c].l) isL = false;
      }
      if (isH) sh = { p: cs[c].h, broken: false };
      if (isL) sl = { p: cs[c].l, broken: false };
    }
    const b = cs[t];
    if (sh && !sh.broken && b.c > sh.p) {
      sh.broken = true;
      events.push({ type: trend === "bear" ? "CHoCH" : "BOS", dir: "bull", level: sh.p, i: t, t: b.t });
      trend = "bull";
    }
    if (sl && !sl.broken && b.c < sl.p) {
      sl.broken = true;
      events.push({ type: trend === "bull" ? "CHoCH" : "BOS", dir: "bear", level: sl.p, i: t, t: b.t });
      trend = "bear";
    }
  }
  return { trend, events: events.slice(-6) };
}

export function fvgs(cs: C[]): Zone[] {
  const a = atrOf(cs);
  const out: Zone[] = [];
  for (let i = 2; i < cs.length; i++) {
    const A = cs[i - 2], B = cs[i];
    if (B.l > A.h && B.l - A.h >= 0.1 * a) out.push({ kind: "FVG", dir: "bull", lo: A.h, hi: B.l, i, t: cs[i - 1].t, filled: 0, tested: 0 });
    else if (B.h < A.l && A.l - B.h >= 0.1 * a) out.push({ kind: "FVG", dir: "bear", lo: B.h, hi: A.l, i, t: cs[i - 1].t, filled: 0, tested: 0 });
  }
  for (const z of out) {
    const size = z.hi - z.lo;
    let pen = 0;
    for (let j = z.i + 1; j < cs.length; j++) {
      if (z.dir === "bull") { if (cs[j].l < z.hi) pen = Math.max(pen, (z.hi - Math.max(cs[j].l, z.lo)) / size); }
      else if (cs[j].h > z.lo) pen = Math.max(pen, (Math.min(cs[j].h, z.hi) - z.lo) / size);
    }
    z.filled = Math.min(1, pen);
  }
  return out.filter((z) => z.filled < 1);
}

export function orderBlocks(cs: C[]): Zone[] {
  const a = atrOf(cs);
  const found: (Zone & { d: number })[] = [];
  const seen = new Set<number>();
  for (let j = 6; j < cs.length; j++) {
    const b = cs[j];
    const range = b.h - b.l;
    let ph = -Infinity, pl = Infinity;
    for (let k = j - 5; k < j; k++) { ph = Math.max(ph, cs[k].h); pl = Math.min(pl, cs[k].l); }
    if (b.c > b.o && range >= 1.3 * a && b.c > ph) {
      for (let k = j - 1; k >= j - 5; k--) {
        if (cs[k].c < cs[k].o) {
          if (!seen.has(k)) { seen.add(k); found.push({ kind: "OB", dir: "bull", lo: cs[k].l, hi: cs[k].h, i: k, t: cs[k].t, filled: 0, tested: 0, d: j }); }
          break;
        }
      }
    } else if (b.c < b.o && range >= 1.3 * a && b.c < pl) {
      for (let k = j - 1; k >= j - 5; k--) {
        if (cs[k].c > cs[k].o) {
          if (!seen.has(k)) { seen.add(k); found.push({ kind: "OB", dir: "bear", lo: cs[k].l, hi: cs[k].h, i: k, t: cs[k].t, filled: 0, tested: 0, d: j }); }
          break;
        }
      }
    }
  }
  const out: Zone[] = [];
  for (const z of found) {
    let broken = false;
    for (let j = z.d + 1; j < cs.length; j++) {
      if (z.dir === "bull") {
        if (cs[j].c < z.lo) { broken = true; break; }
        if (cs[j].l <= z.hi) z.tested++;
      } else {
        if (cs[j].c > z.hi) { broken = true; break; }
        if (cs[j].h >= z.lo) z.tested++;
      }
    }
    if (!broken) out.push({ kind: z.kind, dir: z.dir, lo: z.lo, hi: z.hi, i: z.i, t: z.t, filled: z.filled, tested: z.tested });
  }
  return out.slice(-6);
}

export function liquidity(cs: C[], L = 3) {
  const a = atrOf(cs);
  const sw = swings(cs, L);
  const tol = 0.15 * a;
  const cluster = (pts: Pt[]) => {
    const out: { p: number; n: number }[] = [];
    for (const p of pts.slice(-12)) {
      const g = out.find((x) => Math.abs(x.p - p.p) <= tol);
      if (g) { g.p = (g.p * g.n + p.p) / (g.n + 1); g.n++; } else out.push({ p: p.p, n: 1 });
    }
    return out.filter((x) => x.n >= 2);
  };
  const sweeps: Sweep[] = [];
  const start = Math.max(L + 1, cs.length - 30);
  for (let i = start; i < cs.length; i++) {
    for (const h of sw.highs) {
      if (h.i < i - 1 && h.i > i - 60 && cs[i].h > h.p && cs[i].c < h.p) { sweeps.push({ side: "buy", level: h.p, i, t: cs[i].t }); break; }
    }
    for (const lo of sw.lows) {
      if (lo.i < i - 1 && lo.i > i - 60 && cs[i].l < lo.p && cs[i].c > lo.p) { sweeps.push({ side: "sell", level: lo.p, i, t: cs[i].t }); break; }
    }
  }
  return { eqHighs: cluster(sw.highs), eqLows: cluster(sw.lows), sweeps: sweeps.slice(-4) };
}

export function pdArray(cs: C[], n = 50) {
  const w = cs.slice(-n);
  const hi = Math.max(...w.map((x) => x.h));
  const lo = Math.min(...w.map((x) => x.l));
  const price = cs[cs.length - 1].c;
  const R = hi - lo || 1;
  const pos = (price - lo) / R;
  return {
    hi, lo, eq: (hi + lo) / 2, pos, zone: pos > 0.5 ? "premium" : "discount",
    oteBuy: [hi - 0.79 * R, hi - 0.62 * R] as [number, number],
    oteSell: [lo + 0.62 * R, lo + 0.79 * R] as [number, number],
  };
}

export function srLevels(cs: C[], price: number, L = 3) {
  const a = atrOf(cs);
  const sw = swings(cs.slice(-250), L);
  const pts = [...sw.highs, ...sw.lows].map((x) => x.p).sort((x, y) => x - y);
  const tol = 0.25 * a;
  const groups: { p: number; n: number }[] = [];
  for (const p of pts) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(p - g.p) <= tol) { g.p = (g.p * g.n + p) / (g.n + 1); g.n++; } else groups.push({ p, n: 1 });
  }
  const lv = groups.filter((g) => g.n >= 2);
  return {
    support: lv.filter((g) => g.p < price).sort((x, y) => y.p - x.p).slice(0, 3),
    resistance: lv.filter((g) => g.p > price).sort((x, y) => x.p - y.p).slice(0, 3),
  };
}

export function roundLevels(price: number) {
  const step = price >= 50000 ? 1000 : price >= 10000 ? 500 : price >= 1000 ? 50 : price >= 200 ? 10 : price >= 100 ? 1 : price >= 10 ? 0.5 : price >= 1 ? 0.005 : 0.001;
  const base = Math.floor(price / step) * step;
  return { step, below: [base, base - step], above: [base + step, base + 2 * step] };
}

// ICT kill zones in UTC (New York standard time; shift by one hour in summer).
export function sessionInfo(now: Date) {
  const h = now.getUTCHours() + now.getUTCMinutes() / 60;
  let name = "Off-hours", kz = false;
  if (h >= 7 && h < 10) { name = "London Kill Zone"; kz = true; }
  else if (h >= 12 && h < 15) { name = "New York Kill Zone"; kz = true; }
  else if (h >= 0 && h < 7) name = "Asian session";
  else if (h >= 10 && h < 12) name = "London lunch / pre-NY";
  else if (h >= 15 && h < 20) name = "New York afternoon";
  return { name, kz };
}

export type Det = {
  trend: "bull" | "bear" | "range"; events: Ev[]; fvgs: Zone[]; obs: Zone[];
  liq: ReturnType<typeof liquidity>; pd: ReturnType<typeof pdArray>; sr: ReturnType<typeof srLevels>;
  atr: number; price: number;
};

export function detect(closed: C[]): Det {
  const price = closed[closed.length - 1].c;
  const st = structure(closed);
  return {
    trend: st.trend, events: st.events, fvgs: fvgs(closed).slice(-5), obs: orderBlocks(closed),
    liq: liquidity(closed), pd: pdArray(closed), sr: srLevels(closed, price), atr: atrOf(closed), price,
  };
}

// ---------------- Order flow (Binance taker data) ----------------
export type FRow = { t: string; o: number; h: number; l: number; c: number; vol: number; buy: number };
export type Flag = { t: string; kind: "absorb-buy" | "absorb-sell" | "imb-buy" | "imb-sell"; dp: number };

export function flowSummary(rows: FRow[]) {
  const n = rows.length;
  if (n < 25) return null;
  const delta = rows.map((r) => r.buy - (r.vol - r.buy));
  const cvd: number[] = [];
  let run = 0;
  delta.forEach((d) => { run += d; cvd.push(run); });
  const last10 = delta.slice(-10).reduce((a, b) => a + b, 0);
  const v20 = rows.slice(-20).reduce((s, r) => s + r.vol, 0);
  const d20 = delta.slice(-20).reduce((a, b) => a + b, 0);
  const buyPct = v20 > 0 ? Math.round(((v20 + d20) / 2 / v20) * 100) : 50;
  const cvdUp = cvd[n - 1] > cvd[n - 11];

  const flags: Flag[] = [];
  for (let i = Math.max(20, n - 12); i < n; i++) {
    const r = rows[i];
    const range = r.h - r.l;
    if (range <= 0 || r.vol <= 0) continue;
    let sv = 0;
    for (let j = i - 20; j < i; j++) sv += rows[j].vol;
    if (r.vol < 1.5 * (sv / 20)) continue;
    const dp = delta[i] / r.vol;
    const pos = (r.c - r.l) / range;
    if (dp <= -0.3 && pos >= 0.55) flags.push({ t: r.t, kind: "absorb-buy", dp });
    else if (dp >= 0.3 && pos <= 0.45) flags.push({ t: r.t, kind: "absorb-sell", dp });
    else if (dp >= 0.35 && r.c > r.o) flags.push({ t: r.t, kind: "imb-buy", dp });
    else if (dp <= -0.35 && r.c < r.o) flags.push({ t: r.t, kind: "imb-sell", dp });
  }

  // volume profile over the last 60 candles
  const w = rows.slice(-60);
  const lo = Math.min(...w.map((r) => r.l)), hi = Math.max(...w.map((r) => r.h));
  const K = 24, step = (hi - lo) / K || 1;
  const vol = new Array(K).fill(0);
  for (const r of w) {
    const rg = r.h - r.l;
    const a = Math.min(K - 1, Math.max(0, Math.floor((r.l - lo) / step)));
    const b = Math.min(K - 1, Math.floor((r.h - lo) / step));
    if (rg <= 0) { vol[a] += r.vol; continue; }
    for (let k = a; k <= b; k++) {
      const bl = lo + k * step, bh = bl + step;
      vol[k] += r.vol * (Math.max(0, Math.min(r.h, bh) - Math.max(r.l, bl)) / rg);
    }
  }
  let poc = 0;
  vol.forEach((v, k) => { if (v > vol[poc]) poc = k; });
  const total = vol.reduce((a, b) => a + b, 0);
  let a = poc, b = poc, acc = vol[poc];
  while (acc < total * 0.7 && (a > 0 || b < K - 1)) {
    const up = b < K - 1 ? vol[b + 1] : -1, dn = a > 0 ? vol[a - 1] : -1;
    if (up >= dn) { b++; acc += vol[b]; } else { a--; acc += vol[a]; }
  }
  const pocP = lo + (poc + 0.5) * step, vah = lo + (b + 1) * step, val = lo + a * step;

  const text =
    `Last 10 candles net delta ${last10.toFixed(2)} (${last10 >= 0 ? "buyers" : "sellers"} aggressive); last 20 candles buy share ${buyPct}%; CVD over 10 candles ${cvdUp ? "rising" : "falling"}.\n` +
    `Flags (last 12 candles): ${flags.map((f) => `${f.kind}@${f.t}(${(f.dp * 100).toFixed(0)}%)`).join("; ") || "none"}\n` +
    `Volume profile (last 60 candles): POC ${nf(pocP)}, value area ${nf(val)} - ${nf(vah)}.\n` +
    `Last 15 candles (time,close,volume,delta):\n` +
    rows.slice(-15).map((r, i) => `${r.t},${nf(r.c)},${r.vol.toFixed(2)},${delta[n - 15 + i].toFixed(2)}`).join("\n");
  return { last10, buyPct, cvdUp, flags, poc: pocP, vah, val, text };
}
export type Flow = NonNullable<ReturnType<typeof flowSummary>>;

// ---------------- Confluence checklist (code verifies the AI's idea) ----------------
export type Concepts = { ict: boolean; smc: boolean; snr: boolean; flow: boolean };
export type CItem = { concept: "ICT" | "SMC" | "SNR" | "FLOW"; label: string; ok: boolean; detail: string };

export function confluence(
  dir: "BUY" | "SELL",
  plan: { entry: number; sl: number; tp1: number },
  d: { bias: Det; ctx: Det; ent: Det },
  flow: Flow | null,
  sess: { name: string; kz: boolean },
  sel: Concepts
) {
  const buy = dir === "BUY";
  const want = buy ? "bull" : "bear";
  const items: CItem[] = [];
  const tol = 0.15 * d.ent.atr;
  const inZone = (z: Zone) => plan.entry >= z.lo - tol && plan.entry <= z.hi + tol;
  const zones = [...d.ent.fvgs, ...d.ent.obs, ...d.ctx.fvgs, ...d.ctx.obs].filter((z) => z.dir === want);

  if (sel.smc || sel.ict) {
    const c: "SMC" | "ICT" = sel.smc ? "SMC" : "ICT";
    items.push({ concept: c, label: "HTF bias ស្របទិស", ok: d.bias.trend === want, detail: `Bias TF trend: ${d.bias.trend}` });
    const ev = d.ent.events.slice(-3).find((e) => e.dir === want);
    items.push({ concept: c, label: "BOS/CHoCH លើ Entry TF ស្របទិស", ok: !!ev, detail: ev ? `${ev.type} ${ev.dir} @ ${nf(ev.level)}` : "គ្មាន BOS/CHoCH ស្របទិសក្នុង 3 ចុងក្រោយ" });
    const sw = [...d.ent.liq.sweeps, ...d.ctx.liq.sweeps].find((s) => s.side === (buy ? "sell" : "buy"));
    items.push({ concept: c, label: "Liquidity sweep ស្របទិស", ok: !!sw, detail: sw ? `${sw.side}-side swept @ ${nf(sw.level)}` : "មិនមាន sweep ថ្មីៗ" });
  }
  if (sel.smc) {
    const ob = zones.find((z) => z.kind === "OB" && inZone(z) && z.tested <= 1);
    items.push({ concept: "SMC", label: "Entry ក្នុង Order Block ស្រស់ ស្របទិស", ok: !!ob, detail: ob ? `OB ${nf(ob.lo)} - ${nf(ob.hi)} (tested ${ob.tested})` : "Entry មិនស្ថិតក្នុង OB ស្របទិស" });
  }
  if (sel.ict) {
    const fz = zones.find((z) => z.kind === "FVG" && inZone(z));
    items.push({ concept: "ICT", label: "Entry ក្នុង FVG ស្របទិស", ok: !!fz, detail: fz ? `FVG ${nf(fz.lo)} - ${nf(fz.hi)} (filled ${(fz.filled * 100).toFixed(0)}%)` : "Entry មិនស្ថិតក្នុង FVG ស្របទិស" });
    const pd = d.ctx.pd;
    const rel = (plan.entry - pd.lo) / (pd.hi - pd.lo || 1);
    items.push({ concept: "ICT", label: buy ? "Entry ក្នុង Discount" : "Entry ក្នុង Premium", ok: buy ? rel < 0.5 : rel > 0.5, detail: `ទីតាំងក្នុង range = ${(rel * 100).toFixed(0)}% (0=ទាប, 100=ខ្ពស់)` });
    items.push({ concept: "ICT", label: "ក្នុង Kill Zone", ok: sess.kz, detail: sess.name });
  }
  if (sel.snr) {
    const lv = buy ? d.ent.sr.support : d.ent.sr.resistance;
    const near = lv.find((g) => Math.abs(g.p - plan.entry) <= 0.6 * d.ent.atr);
    items.push({ concept: "SNR", label: buy ? "Entry ជិត Support" : "Entry ជិត Resistance", ok: !!near, detail: near ? `${nf(near.p)} (touch ${near.n})` : "គ្មាន S/R ជិត Entry" });
    const opp = (buy ? d.ent.sr.resistance : d.ent.sr.support).find((g) => (buy ? g.p > plan.entry && g.p < plan.tp1 : g.p < plan.entry && g.p > plan.tp1));
    items.push({ concept: "SNR", label: "ផ្លូវទៅ TP1 គ្មាន S/R ឃាត់", ok: !opp, detail: opp ? `ជាប់ ${nf(opp.p)} (touch ${opp.n}) មុន TP1` : "ស្អាត" });
  }
  if (sel.flow && flow) {
    items.push({ concept: "FLOW", label: "Delta 10 candle ស្របទិស", ok: buy ? flow.last10 > 0 : flow.last10 < 0, detail: `net delta ${flow.last10.toFixed(2)}` });
    items.push({ concept: "FLOW", label: "CVD ស្របទិស", ok: buy ? flow.cvdUp : !flow.cvdUp, detail: flow.cvdUp ? "CVD កំពុងឡើង" : "CVD កំពុងចុះ" });
    const fl = flow.flags.find((f) => f.kind.endsWith(buy ? "buy" : "sell"));
    items.push({ concept: "FLOW", label: "Absorption/Imbalance ស្របទិស", ok: !!fl, detail: fl ? `${fl.kind} @ ${fl.t}` : "គ្មាន flag ស្របទិស" });
  }
  const seen = new Set<string>();
  const uniq = items.filter((i) => (seen.has(i.label) ? false : (seen.add(i.label), true)));
  const ok = uniq.filter((i) => i.ok).length;
  return { items: uniq, ok, total: uniq.length };
}
