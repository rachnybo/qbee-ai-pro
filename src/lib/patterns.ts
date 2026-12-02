import { atr, ema, snrLevels, swingPts, structure, sweep, fvgs, obs, type C, type Zone } from "./confluence";

export type Side = "bull" | "bear";
export type Group = "QM" | "RBS" | "SBR" | "TL" | "ICT" | "SNR";
export type Model = { name: string; group: Group; side: Side; w: number; entry: number; sl: number; tp: number; rr: number; note: string };
export type Line = { kind: "support" | "resistance"; now: number; state: "bounce" | "break" | "near" };
type Pt = { i: number; p: number; k: "H" | "L" };

const f = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(2) : x.toFixed(5));

// swing ឆ្លាស់ H-L-H-L
function alt(cs: C[]): Pt[] {
  const sw = swingPts(cs, 3);
  const all: Pt[] = [
    ...sw.hi.map((x) => ({ i: x.i, p: x.p, k: "H" as const })),
    ...sw.lo.map((x) => ({ i: x.i, p: x.p, k: "L" as const })),
  ].sort((p, q) => p.i - q.i);
  const out: Pt[] = [];
  for (const x of all) {
    const l = out[out.length - 1];
    if (l && l.k === x.k) {
      if ((x.k === "H" && x.p > l.p) || (x.k === "L" && x.p < l.p)) out[out.length - 1] = x;
    } else out.push(x);
  }
  return out;
}

function mk(group: Group, name: string, side: Side, w: number, entry: number, sl: number, tp: number, a: number, note: string): Model | null {
  if (![entry, sl, tp, a].every((x) => Number.isFinite(x))) return null;
  const risk = side === "bull" ? entry - sl : sl - entry;
  const reward = side === "bull" ? tp - entry : entry - tp;
  if (risk <= 0 || reward <= 0 || risk > 4 * a) return null;
  const rr = reward / risk;
  if (rr < 1.2) return null;
  return { name, group, side, w, entry, sl, tp, rr: +rr.toFixed(2), note };
}

function targets(side: Side, price: number, pts: Pt[], a: number): number[] {
  if (side === "bull") return pts.filter((x) => x.k === "H" && x.p > price + 0.8 * a).map((x) => x.p).sort((p, q) => p - q);
  return pts.filter((x) => x.k === "L" && x.p < price - 0.8 * a).map((x) => x.p).sort((p, q) => q - p);
}

// ---------- Quasimodo ----------
function quasimodo(cs: C[], pts: Pt[], a: number, price: number): Model[] {
  const n = cs.length;
  let bearM: Model | null = null;
  let bullM: Model | null = null;
  for (let s = Math.max(0, pts.length - 9); s + 3 < pts.length; s++) {
    const p0 = pts[s], p1 = pts[s + 1], p2 = pts[s + 2], p3 = pts[s + 3];
    if (p0.k === "L" && p1.k === "H" && p2.k === "L" && p3.k === "H" && p2.p > p0.p && p3.p > p1.p) {
      let brk = -1;
      for (let k = p3.i + 1; k < n; k++) if (cs[k].c < p2.p) { brk = k; break; }
      if (brk < 0 || n - 1 - brk > 60) continue;
      let invalid = false, low = Infinity;
      for (let k = p3.i + 1; k < n; k++) { if (cs[k].c > p3.p) invalid = true; low = Math.min(low, cs[k].l); }
      if (invalid) continue;
      const level = p1.p;
      if (price > level + 0.3 * a || price < level - 1.5 * a) continue;
      const m = mk("QM", "Quasimodo SELL", "bear", 30, level, p3.p + 0.25 * a, low, a,
        `HH ${f(p3.p)} → បែក HL ${f(p2.p)} → តំបន់ QM ${f(level)}`);
      if (m) bearM = m;
    } else if (p0.k === "H" && p1.k === "L" && p2.k === "H" && p3.k === "L" && p2.p < p0.p && p3.p < p1.p) {
      let brk = -1;
      for (let k = p3.i + 1; k < n; k++) if (cs[k].c > p2.p) { brk = k; break; }
      if (brk < 0 || n - 1 - brk > 60) continue;
      let invalid = false, high = -Infinity;
      for (let k = p3.i + 1; k < n; k++) { if (cs[k].c < p3.p) invalid = true; high = Math.max(high, cs[k].h); }
      if (invalid) continue;
      const level = p1.p;
      if (price < level - 0.3 * a || price > level + 1.5 * a) continue;
      const m = mk("QM", "Quasimodo BUY", "bull", 30, level, p3.p - 0.25 * a, high, a,
        `LL ${f(p3.p)} → បែក LH ${f(p2.p)} → តំបន់ QM ${f(level)}`);
      if (m) bullM = m;
    }
  }
  const out: Model[] = [];
  if (bearM) out.push(bearM);
  if (bullM) out.push(bullM);
  return out;
}

// ---------- RBS / SBR ----------
function flips(cs: C[], pts: Pt[], a: number, price: number): Model[] {
  const n = cs.length, tol = 0.3 * a;
  const hs = pts.filter((x) => x.k === "H").slice(-8);
  const ls = pts.filter((x) => x.k === "L").slice(-8);
  let bestR: Model | null = null;
  let bestS: Model | null = null;

  for (const h of hs) {
    const lvl = h.p;
    let brk = -1;
    for (let k = h.i + 1; k < n; k++) if (cs[k].c > lvl + 0.2 * a) { brk = k; break; }
    if (brk < 0 || brk >= n - 1 || n - 1 - brk > 80) continue;
    let failed = false, hi = -Infinity;
    for (let k = brk; k < n; k++) { if (k > brk && cs[k].c < lvl - tol) failed = true; hi = Math.max(hi, cs[k].h); }
    if (failed || hi - lvl < a) continue;
    if (price < lvl - tol || price > lvl + 0.8 * a) continue;
    const touches = hs.filter((x) => Math.abs(x.p - lvl) <= tol).length;
    const entry = price >= lvl ? lvl + 0.05 * a : price;
    const recentLow = Math.min(...cs.slice(-5).map((x) => x.l));
    const sl = Math.min(lvl - 0.5 * a, recentLow - 0.1 * a);
    const m = mk("RBS", "RBS BUY (Resistance→Support)", "bull", 25 + Math.min(10, (touches - 1) * 5), entry, sl, hi, a,
      `Resistance ${f(lvl)} (${touches}x) ត្រូវបែក ហើយ retest ជា Support`);
    if (m && (!bestR || Math.abs(m.entry - price) < Math.abs(bestR.entry - price))) bestR = m;
  }

  for (const l of ls) {
    const lvl = l.p;
    let brk = -1;
    for (let k = l.i + 1; k < n; k++) if (cs[k].c < lvl - 0.2 * a) { brk = k; break; }
    if (brk < 0 || brk >= n - 1 || n - 1 - brk > 80) continue;
    let failed = false, lo = Infinity;
    for (let k = brk; k < n; k++) { if (k > brk && cs[k].c > lvl + tol) failed = true; lo = Math.min(lo, cs[k].l); }
    if (failed || lvl - lo < a) continue;
    if (price > lvl + tol || price < lvl - 0.8 * a) continue;
    const touches = ls.filter((x) => Math.abs(x.p - lvl) <= tol).length;
    const entry = price <= lvl ? lvl - 0.05 * a : price;
    const recentHigh = Math.max(...cs.slice(-5).map((x) => x.h));
    const sl = Math.max(lvl + 0.5 * a, recentHigh + 0.1 * a);
    const m = mk("SBR", "SBR SELL (Support→Resistance)", "bear", 25 + Math.min(10, (touches - 1) * 5), entry, sl, lo, a,
      `Support ${f(lvl)} (${touches}x) ត្រូវបែក ហើយ retest ជា Resistance`);
    if (m && (!bestS || Math.abs(m.entry - price) < Math.abs(bestS.entry - price))) bestS = m;
  }

  const out: Model[] = [];
  if (bestR) out.push(bestR);
  if (bestS) out.push(bestS);
  return out;
}

// ---------- Trendline ----------
function trendlines(cs: C[], pts: Pt[], a: number, price: number): { lines: Line[]; models: Model[] } {
  const n = cs.length;
  const lines: Line[] = [];
  const models: Model[] = [];
  const lows = pts.filter((x) => x.k === "L");
  const highs = pts.filter((x) => x.k === "H");
  const last = cs[n - 1];

  if (lows.length >= 2) {
    const l1 = lows[lows.length - 2], l2 = lows[lows.length - 1];
    if (l2.p > l1.p && l2.i - l1.i >= 5) {
      const slope = (l2.p - l1.p) / (l2.i - l1.i);
      const at = (k: number) => l2.p + slope * (k - l2.i);
      let ok = true;
      for (let k = l2.i + 1; k < n - 1; k++) if (cs[k].c < at(k) - 0.2 * a) { ok = false; break; }
      const now = at(n - 1);
      if (ok) {
        if (last.c < now - 0.2 * a) {
          lines.push({ kind: "support", now, state: "break" });
          const t = targets("bear", price, pts, a)[0];
          if (t !== undefined) {
            const m = mk("TL", "Trendline break SELL", "bear", 22, price, now + 0.5 * a, t, a, `បែក Trendline ឡើង ${f(now)}`);
            if (m) models.push(m);
          }
        } else if (price - now >= -0.2 * a && price - now <= 0.5 * a && last.l <= now + 0.3 * a && last.c > now) {
          lines.push({ kind: "support", now, state: "bounce" });
          const t = targets("bull", price, pts, a)[0];
          if (t !== undefined) {
            const m = mk("TL", "Trendline bounce BUY", "bull", 20, price, now - 0.6 * a, t, a, `ត្រឡប់ពី Trendline ឡើង ${f(now)}`);
            if (m) models.push(m);
          }
        } else lines.push({ kind: "support", now, state: "near" });
      }
    }
  }

  if (highs.length >= 2) {
    const h1 = highs[highs.length - 2], h2 = highs[highs.length - 1];
    if (h2.p < h1.p && h2.i - h1.i >= 5) {
      const slope = (h2.p - h1.p) / (h2.i - h1.i);
      const at = (k: number) => h2.p + slope * (k - h2.i);
      let ok = true;
      for (let k = h2.i + 1; k < n - 1; k++) if (cs[k].c > at(k) + 0.2 * a) { ok = false; break; }
      const now = at(n - 1);
      if (ok) {
        if (last.c > now + 0.2 * a) {
          lines.push({ kind: "resistance", now, state: "break" });
          const t = targets("bull", price, pts, a)[0];
          if (t !== undefined) {
            const m = mk("TL", "Trendline break BUY", "bull", 22, price, now - 0.5 * a, t, a, `បែក Trendline ចុះ ${f(now)}`);
            if (m) models.push(m);
          }
        } else if (price - now <= 0.2 * a && price - now >= -0.5 * a && last.h >= now - 0.3 * a && last.c < now) {
          lines.push({ kind: "resistance", now, state: "bounce" });
          const t = targets("bear", price, pts, a)[0];
          if (t !== undefined) {
            const m = mk("TL", "Trendline bounce SELL", "bear", 20, price, now + 0.6 * a, t, a, `ត្រឡប់ពី Trendline ចុះ ${f(now)}`);
            if (m) models.push(m);
          }
        } else lines.push({ kind: "resistance", now, state: "near" });
      }
    }
  }
  return { lines, models };
}

// ---------- ICT entry model ----------
function ictModels(cs: C[], pts: Pt[], a: number, price: number, nowD: Date): Model[] {
  const sw = swingPts(cs);
  const st = structure(cs);
  const sp = sweep(cs, sw);
  const zones: (Zone & { kind: string })[] = [
    ...fvgs(cs, a, price).map((z) => ({ ...z, kind: "FVG" })),
    ...obs(cs, a, price).map((z) => ({ ...z, kind: "OB" })),
  ];
  const win = cs.slice(-50);
  const hi = Math.max(...win.map((x) => x.h)), lo = Math.min(...win.map((x) => x.l));
  const pos = hi > lo ? (price - lo) / (hi - lo) : 0.5;
  const h = nowD.getUTCHours();
  const kz = (h >= 7 && h < 10) || (h >= 12 && h < 15);
  const out: Model[] = [];

  for (const side of ["bull", "bear"] as Side[]) {
    const z = zones
      .filter((x) => x.side === side && x.near)
      .sort((p, q) => Math.abs((p.lo + p.hi) / 2 - price) - Math.abs((q.lo + q.hi) / 2 - price))[0];
    if (!z) continue;
    const sweepOk = sp?.side === side;
    const evOk = st.event?.side === side;
    const pdOk = side === "bull" ? pos < 0.5 : pos > 0.5;
    if (!sweepOk && !evOk) continue;
    const w = 14 + (sweepOk ? 10 : 0) + (evOk ? (st.event?.type === "CHoCH" ? 12 : 8) : 0) + (pdOk ? 6 : 0) + (kz ? 5 : 0);
    const entry = side === "bull" ? Math.min(price, z.hi) : Math.max(price, z.lo);
    const ext = side === "bull" ? Math.min(...cs.slice(-15).map((x) => x.l)) : Math.max(...cs.slice(-15).map((x) => x.h));
    const sl = side === "bull" ? Math.min(z.lo, ext) - 0.15 * a : Math.max(z.hi, ext) + 0.15 * a;
    const t = targets(side, price, pts, a)[0];
    if (t === undefined) continue;
    const chain = [sweepOk ? "Sweep" : "", evOk ? st.event?.type ?? "" : "", z.kind].filter(Boolean).join(" → ");
    const m = mk("ICT", `ICT ${side === "bull" ? "BUY" : "SELL"}: ${chain}`, side, w, entry, sl, t, a,
      `${z.kind} ${f(z.lo)}-${f(z.hi)}${pdOk ? (side === "bull" ? ", discount" : ", premium") : ""}${kz ? ", killzone" : ""}`);
    if (m) out.push(m);
  }
  return out;
}

// ---------- SNR ----------
function snrModels(cs: C[], pts: Pt[], a: number, price: number): Model[] {
  const s = snrLevels(cs, a, price);
  const out: Model[] = [];
  const sup = s.sup[0], res = s.res[0];
  if (sup && price - sup.p <= a) {
    const t = res && res.p > price + 0.8 * a ? res.p : targets("bull", price, pts, a)[0];
    if (t !== undefined) {
      const m = mk("SNR", "SNR BUY (Support)", "bull", 12 + (s.bullRej ? 8 : 0) + (sup.flip ? 5 : 0) + Math.min(5, (sup.touches - 2) * 2),
        price, sup.p - 0.5 * a, t, a, `Support ${f(sup.p)} (${sup.touches}x${sup.flip ? ", flip" : ""})${s.bullRej ? " + rejection" : ""}`);
      if (m) out.push(m);
    }
  }
  if (res && res.p - price <= a) {
    const t = sup && sup.p < price - 0.8 * a ? sup.p : targets("bear", price, pts, a)[0];
    if (t !== undefined) {
      const m = mk("SNR", "SNR SELL (Resistance)", "bear", 12 + (s.bearRej ? 8 : 0) + (res.flip ? 5 : 0) + Math.min(5, (res.touches - 2) * 2),
        price, res.p + 0.5 * a, t, a, `Resistance ${f(res.p)} (${res.touches}x${res.flip ? ", flip" : ""})${s.bearRej ? " + rejection" : ""}`);
      if (m) out.push(m);
    }
  }
  return out;
}

function biasOf(cs: C[]): { side: Side | null; str: number } {
  if (cs.length < 60) return { side: null, str: 0 };
  const st = structure(cs);
  const c = cs.map((x) => x.c);
  const e50 = ema(c, 50), e200 = ema(c, 200);
  const v = (st.trend === "up" ? 1 : st.trend === "down" ? -1 : 0) + (e50[e50.length - 1] > e200[e200.length - 1] ? 1 : -1);
  return { side: v > 0 ? "bull" : v < 0 ? "bear" : null, str: Math.abs(v) };
}

export type Best = { name: string; group: Group; entry: number; sl: number; tp1: number; tp2: number; rr: number; entryType: "LIMIT" | "MARKET" };
export type TfResult = {
  tf: string; price: number; atr: number; score: number; direction: "BUY" | "SELL" | "WAIT";
  bull: number; bear: number; best: Best | null; models: Model[]; lines: Line[];
  bias: Side | null; biasFrom: string; confluence: boolean; candleTime: string; reason: string;
};

export function scanTf(tf: string, cs: C[], htf: C[] | null, htfName: string, minScore: number, nowD: Date): TfResult {
  const a = atr(cs);
  const price = cs[cs.length - 1].c;
  const pts = alt(cs);
  const tl = trendlines(cs, pts, a, price);
  const models: Model[] = [
    ...quasimodo(cs, pts, a, price),
    ...flips(cs, pts, a, price),
    ...tl.models,
    ...ictModels(cs, pts, a, price, nowD),
    ...snrModels(cs, pts, a, price),
  ];
  const b = biasOf(htf && htf.length >= 60 ? htf : cs);
  const bull = models.filter((m) => m.side === "bull").reduce((s, m) => s + m.w, 0);
  const bear = models.filter((m) => m.side === "bear").reduce((s, m) => s + m.w, 0);
  const lead: Side = bull >= bear ? "bull" : "bear";
  const lm = models.filter((m) => m.side === lead);
  const groups = new Set(lm.map((m) => m.group));

  const boost = new Map<Model, number>();
  let confluence = false;
  for (let i = 0; i < lm.length; i++) {
    for (let j = i + 1; j < lm.length; j++) {
      if (lm[i].group !== lm[j].group && Math.abs(lm[i].entry - lm[j].entry) <= 0.5 * a) {
        confluence = true;
        boost.set(lm[i], 10);
        boost.set(lm[j], 10);
      }
    }
  }

  let raw = Math.max(bull, bear) + Math.max(0, groups.size - 1) * 8 + (confluence ? 10 : 0);
  if (b.side) raw += b.side === lead ? 8 + b.str * 2 : -15;
  if (!models.length) raw = 0;
  const score = Math.max(0, Math.min(100, Math.round(raw)));

  const cand = lm
    .filter((m) => m.rr >= 1.5)
    .sort((x, y) => y.w + (boost.get(y) ?? 0) - (x.w + (boost.get(x) ?? 0)));
  const top = cand[0];

  let best: Best | null = null;
  if (top) {
    const tg = targets(lead, price, pts, a);
    const tp2 = (lead === "bull" ? tg.find((x) => x > top.tp + 0.2 * a) : tg.find((x) => x < top.tp - 0.2 * a)) ?? top.tp + (top.tp - top.entry);
    best = {
      name: top.name, group: top.group, entry: top.entry, sl: top.sl, tp1: top.tp, tp2, rr: top.rr,
      entryType: Math.abs(top.entry - price) <= 0.15 * a ? "MARKET" : "LIMIT",
    };
  }

  const strong = Math.abs(bull - bear) >= 8;
  const direction: "BUY" | "SELL" | "WAIT" = best && score >= minScore && strong ? (lead === "bull" ? "BUY" : "SELL") : "WAIT";
  let reason: string;
  if (direction !== "WAIT") reason = `${best?.name}${confluence ? " + Confluence zone" : ""}${groups.size > 1 ? ` (${groups.size} ក្រុមស្របគ្នា)` : ""}`;
  else if (!models.length) reason = "មិនទាន់មាន setup";
  else if (!best) reason = "RR ទាប (<1.5)";
  else if (!strong) reason = "Model ទិសផ្ទុយគ្នា";
  else reason = `Score ${score} < ${minScore}`;

  return {
    tf, price, atr: a, score, direction, bull, bear, best,
    models: models.sort((x, y) => y.w - x.w).slice(0, 8),
    lines: tl.lines, bias: b.side, biasFrom: htf && htf.length >= 60 ? htfName : tf,
    confluence, candleTime: cs[cs.length - 1].t, reason,
  };
}
