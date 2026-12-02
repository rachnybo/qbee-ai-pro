export type C = { t: string; o: number; h: number; l: number; c: number };
export type Concepts = { ICT: boolean; SMT: boolean; SNR: boolean; ORDERFLOW: boolean };
export type Flow = { buyPct: number; sumD: number; cvd10: number };
type Side = "bull" | "bear";
type Part = { name: string; side: Side | null; pts: number; max: number; note: string };

const f = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(2) : x.toFixed(5));

// គូ correlated សម្រាប់ SMT (inverse = ទិសផ្ទុយ)
export const SMT_MAP: Record<string, { sym: string; inverse: boolean }[]> = {
  "XAU/USD": [{ sym: "XAG/USD", inverse: false }, { sym: "EUR/USD", inverse: false }],
  "EUR/USD": [{ sym: "GBP/USD", inverse: false }, { sym: "USD/CHF", inverse: true }],
  "GBP/USD": [{ sym: "EUR/USD", inverse: false }, { sym: "USD/CHF", inverse: true }],
  "BTC/USD": [{ sym: "ETH/USD", inverse: false }],
  "ETH/USD": [{ sym: "BTC/USD", inverse: false }],
};

function atr(cs: C[], p = 14) {
  let out = 0;
  for (let i = 0; i < cs.length; i++) {
    const pc = i > 0 ? cs[i - 1].c : cs[i].c;
    const tr = Math.max(cs[i].h - cs[i].l, Math.abs(cs[i].h - pc), Math.abs(cs[i].l - pc));
    out = i === 0 ? tr : i < p ? (out * i + tr) / (i + 1) : (out * (p - 1) + tr) / p;
  }
  return out;
}

function ema(vals: number[], p: number) {
  const k = 2 / (p + 1);
  const out: number[] = [];
  for (let i = 0; i < vals.length; i++) out.push(i === 0 ? vals[0] : vals[i] * k + out[i - 1] * (1 - k));
  return out;
}

function swingPts(cs: C[], L = 3) {
  const hi: { i: number; p: number }[] = [];
  const lo: { i: number; p: number }[] = [];
  for (let i = L; i < cs.length - L; i++) {
    let h = true, l = true;
    for (let j = i - L; j <= i + L; j++) {
      if (j === i) continue;
      if (cs[j].h > cs[i].h) h = false;
      if (cs[j].l < cs[i].l) l = false;
    }
    if (h) hi.push({ i, p: cs[i].h });
    if (l) lo.push({ i, p: cs[i].l });
  }
  return { hi, lo };
}

type Struct = { trend: "up" | "down" | "range"; event: { side: Side; type: "BOS" | "CHoCH"; level: number } | null };

function structure(cs: C[]): Struct {
  const { hi, lo } = swingPts(cs);
  if (hi.length < 2 || lo.length < 2) return { trend: "range", event: null };
  const [h1, h2] = hi.slice(-2);
  const [l1, l2] = lo.slice(-2);
  const trend = h2.p > h1.p && l2.p > l1.p ? "up" : h2.p < h1.p && l2.p < l1.p ? "down" : "range";
  let bu = -1, be = -1;
  for (let k = h2.i + 1; k < cs.length; k++) if (cs[k].c > h2.p) { bu = k; break; }
  for (let k = l2.i + 1; k < cs.length; k++) if (cs[k].c < l2.p) { be = k; break; }
  const from = cs.length - 12;
  if (Math.max(bu, be) < from) return { trend, event: null };
  if (bu >= be) return { trend, event: { side: "bull", type: trend === "up" ? "BOS" : "CHoCH", level: h2.p } };
  return { trend, event: { side: "bear", type: trend === "down" ? "BOS" : "CHoCH", level: l2.p } };
}

function sweep(cs: C[], sw: ReturnType<typeof swingPts>) {
  for (let k = cs.length - 1; k >= Math.max(0, cs.length - 10); k--) {
    for (const s of sw.hi) if (s.i < k - 1 && s.i > k - 80 && cs[k].h > s.p && cs[k].c < s.p) return { side: "bear" as Side, level: s.p, t: cs[k].t };
    for (const s of sw.lo) if (s.i < k - 1 && s.i > k - 80 && cs[k].l < s.p && cs[k].c > s.p) return { side: "bull" as Side, level: s.p, t: cs[k].t };
  }
  return null;
}

type Zone = { side: Side; lo: number; hi: number; near: boolean };

function fvgs(cs: C[], a: number, price: number): Zone[] {
  const out: Zone[] = [];
  for (let i = Math.max(2, cs.length - 120); i < cs.length; i++) {
    const A = cs[i - 2], B = cs[i];
    let side: Side | null = null, lo = 0, hi = 0;
    if (A.h < B.l) { side = "bull"; lo = A.h; hi = B.l; }
    else if (A.l > B.h) { side = "bear"; lo = B.h; hi = A.l; }
    if (!side || hi - lo < 0.3 * a) continue;
    let filled = false;
    for (let k = i + 1; k < cs.length; k++) if (side === "bull" ? cs[k].l <= lo : cs[k].h >= hi) { filled = true; break; }
    if (!filled) out.push({ side, lo, hi, near: price >= lo - 0.5 * a && price <= hi + 0.5 * a });
  }
  return out.slice(-3);
}

function obs(cs: C[], a: number, price: number): Zone[] {
  const out: Zone[] = [];
  const seen = new Set<string>();
  for (let i = Math.max(6, cs.length - 120); i < cs.length; i++) {
    if (Math.abs(cs[i].c - cs[i].o) < 1.5 * a) continue;
    const up = cs[i].c > cs[i].o;
    for (let j = i - 1; j >= i - 5; j--) {
      if (up ? !(cs[j].c < cs[j].o) : !(cs[j].c > cs[j].o)) continue;
      const lo = cs[j].l, hi = cs[j].h;
      const key = `${lo}-${hi}`;
      let mit = false;
      for (let k = i + 1; k < cs.length; k++) if (up ? cs[k].c < lo : cs[k].c > hi) { mit = true; break; }
      if (!mit && !seen.has(key)) {
        seen.add(key);
        out.push({ side: up ? "bull" : "bear", lo, hi, near: price >= lo - 0.3 * a && price <= hi + 0.3 * a });
      }
      break;
    }
  }
  return out.slice(-3);
}

function pools(sw: ReturnType<typeof swingPts>, a: number) {
  const out: string[] = [];
  const h = sw.hi.slice(-6), l = sw.lo.slice(-6);
  for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) if (Math.abs(h[i].p - h[j].p) <= 0.15 * a) out.push(`EQH ~${f((h[i].p + h[j].p) / 2)}`);
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) if (Math.abs(l[i].p - l[j].p) <= 0.15 * a) out.push(`EQL ~${f((l[i].p + l[j].p) / 2)}`);
  return Array.from(new Set(out)).slice(0, 4);
}

// UTC (ប្រហាក់ប្រហែល: ពេលរដូវក្តៅ US/UK ប្តូរ ១ ម៉ោង)
function killzone(now: Date) {
  const h = now.getUTCHours();
  if (h >= 7 && h < 10) return "London";
  if (h >= 12 && h < 15) return "New York";
  return null;
}

function snrLevels(cs: C[], a: number, price: number) {
  const sw = swingPts(cs, 3);
  const pts = [...sw.hi, ...sw.lo].map((s) => s.p).sort((x, y) => x - y);
  const tol = 0.3 * a;
  const groups: number[][] = [];
  for (const p of pts) {
    const g = groups[groups.length - 1];
    if (g && p - g[g.length - 1] <= tol) g.push(p);
    else groups.push([p]);
  }
  const levels = groups
    .filter((g) => g.length >= 2)
    .map((g) => {
      const p = g.reduce((s, x) => s + x, 0) / g.length;
      let last = 0, changes = 0;
      for (const x of cs) {
        const st = x.c > p + tol ? 1 : x.c < p - tol ? -1 : 0;
        if (st !== 0) { if (last !== 0 && st !== last) changes++; last = st; }
      }
      return { p, touches: g.length, flip: changes >= 1 };
    });
  const sup = levels.filter((l) => l.p <= price).sort((x, y) => y.p - x.p).slice(0, 2);
  const res = levels.filter((l) => l.p > price).sort((x, y) => x.p - y.p).slice(0, 2);
  const last3 = cs.slice(-3);
  const bullRej = sup[0] ? last3.some((x) => x.h > x.l && x.l <= sup[0].p + 0.2 * a && x.c > sup[0].p && Math.min(x.o, x.c) - x.l >= 0.5 * (x.h - x.l)) : false;
  const bearRej = res[0] ? last3.some((x) => x.h > x.l && x.h >= res[0].p - 0.2 * a && x.c < res[0].p && x.h - Math.max(x.o, x.c) >= 0.5 * (x.h - x.l)) : false;
  return { sup, res, bullRej, bearRej };
}

function smtCheck(main: C[], other: C[], inverse: boolean, n = 20): Side | null {
  if (main.length < n || other.length < n) return null;
  const m = main.slice(-n), o = other.slice(-n);
  const hiNew = (x: C[]) => Math.max(...x.slice(-5).map((c) => c.h)) > Math.max(...x.slice(0, n - 5).map((c) => c.h));
  const loNew = (x: C[]) => Math.min(...x.slice(-5).map((c) => c.l)) < Math.min(...x.slice(0, n - 5).map((c) => c.l));
  const bearSmt = hiNew(m) !== (inverse ? loNew(o) : hiNew(o));
  const bullSmt = loNew(m) !== (inverse ? hiNew(o) : loNew(o));
  if (bearSmt && !bullSmt) return "bear";
  if (bullSmt && !bearSmt) return "bull";
  return null;
}

export function runConfluence(inp: {
  cs: C[][];
  price: number;
  concepts: Concepts;
  smt: { sym: string; inverse: boolean; cs: C[] }[];
  flow: Flow | null;
  now: Date;
  minScore: number;
}) {
  const { cs, price, concepts: cx, now, minScore } = inp;
  const htf = cs[0], ent = cs[2];
  const a = atr(ent);
  const parts: Part[] = [];
  const lines: string[] = [];

  // HTF bias (តែងតែបើក)
  const hs = structure(htf);
  const e50 = ema(htf.map((x) => x.c), 50), e200 = ema(htf.map((x) => x.c), 200);
  const emaSide: Side = e50[e50.length - 1] > e200[e200.length - 1] ? "bull" : "bear";
  const v = (hs.trend === "up" ? 1 : hs.trend === "down" ? -1 : 0) + (emaSide === "bull" ? 1 : -1);
  parts.push({ name: "HTF bias", side: v > 0 ? "bull" : v < 0 ? "bear" : null, pts: Math.abs(v) * 10, max: 20, note: `structure ${hs.trend}, EMA50 ${emaSide === "bull" ? ">" : "<"} EMA200` });

  let kz: string | null = null;
  if (cx.ICT) {
    const st = structure(ent);
    const sw = swingPts(ent);
    const sp = sweep(ent, sw);
    const win = ent.slice(-50);
    const hi = Math.max(...win.map((x) => x.h)), lo = Math.min(...win.map((x) => x.l));
    const pos = hi > lo ? (price - lo) / (hi - lo) : 0.5;
    const fv = fvgs(ent, a, price), ob = obs(ent, a, price);
    kz = killzone(now);

    parts.push({ name: "ICT structure", side: st.event?.side ?? null, pts: st.event ? 10 : 0, max: 10, note: st.event ? `${st.event.side} ${st.event.type} @ ${f(st.event.level)}` : `no recent BOS/CHoCH (trend ${st.trend})` });
    parts.push({ name: "ICT liquidity sweep", side: sp?.side ?? null, pts: sp ? 8 : 0, max: 8, note: sp ? `${sp.side === "bull" ? "sell-side" : "buy-side"} liquidity swept @ ${f(sp.level)} (${sp.t})` : "no recent sweep" });
    parts.push({ name: "ICT premium/discount", side: pos < 0.5 ? "bull" : "bear", pts: Math.round(7 * Math.min(1, Math.abs(pos - 0.5) / 0.25)), max: 7, note: `${Math.round(pos * 100)}% of 50-bar range (${pos < 0.5 ? "discount" : "premium"})` });
    const nb = [...fv, ...ob].filter((z) => z.near && z.side === "bull").length;
    const ns = [...fv, ...ob].filter((z) => z.near && z.side === "bear").length;
    parts.push({ name: "ICT OB/FVG at price", side: nb === ns ? null : nb > ns ? "bull" : "bear", pts: nb === ns ? 0 : 10, max: 10, note: `near bull POI ${nb}, near bear POI ${ns}` });

    const z = (x: Zone) => `${x.side} ${f(x.lo)}-${f(x.hi)}${x.near ? " (AT PRICE)" : ""}`;
    lines.push(`ICT: structure=${st.trend}${st.event ? `, ${st.event.side} ${st.event.type} @ ${f(st.event.level)}` : ""}; sweep=${sp ? `${sp.side} @ ${f(sp.level)}` : "none"}; range position ${Math.round(pos * 100)}%`);
    lines.push(`FVG (unfilled): ${fv.map(z).join("; ") || "-"}`);
    lines.push(`OB (unmitigated): ${ob.map(z).join("; ") || "-"}`);
    lines.push(`Liquidity pools: ${pools(sw, a).join("; ") || "-"}; killzone: ${kz ?? "none"}`);
  }

  if (cx.SNR) {
    const s = snrLevels(ent, a, price);
    const ds = s.sup[0] ? price - s.sup[0].p : Infinity, dr = s.res[0] ? s.res[0].p - price : Infinity;
    const nearS = ds <= a, nearR = dr <= a;
    let side: Side | null = null, pts = 0, note = "no level near price";
    if (nearS && (!nearR || ds <= dr)) { side = "bull"; pts = s.bullRej ? 15 : 8; note = `support ${f(s.sup[0].p)} (${s.sup[0].touches} touches${s.sup[0].flip ? ", flip" : ""})${s.bullRej ? " + rejection wick" : ""}`; }
    else if (nearR) { side = "bear"; pts = s.bearRej ? 15 : 8; note = `resistance ${f(s.res[0].p)} (${s.res[0].touches} touches${s.res[0].flip ? ", flip" : ""})${s.bearRej ? " + rejection wick" : ""}`; }
    parts.push({ name: "SNR", side, pts, max: 15, note });
    const fl = (l: { p: number; touches: number; flip: boolean }) => `${f(l.p)}(${l.touches}x${l.flip ? ",flip" : ""})`;
    lines.push(`SNR: support ${s.sup.map(fl).join(", ") || "-"} | resistance ${s.res.map(fl).join(", ") || "-"}`);
  }

  if (cx.SMT) {
    const res = inp.smt.map((p) => ({ sym: p.sym, r: smtCheck(ent, p.cs, p.inverse) }));
    const nb = res.filter((x) => x.r === "bull").length, ns = res.filter((x) => x.r === "bear").length;
    const tot = Math.max(1, res.length);
    parts.push({ name: "SMT divergence", side: nb === ns ? null : nb > ns ? "bull" : "bear", pts: nb === ns ? 0 : Math.round((15 * Math.max(nb, ns)) / tot), max: 15, note: res.map((x) => `${x.sym}:${x.r ?? "none"}`).join(", ") || "no pair data" });
    lines.push(`SMT: ${res.map((x) => `${x.sym}=${x.r ?? "none"}`).join("; ") || "no correlated pair data"}`);
  }

  if (cx.ORDERFLOW) {
    if (inp.flow) {
      const fl = inp.flow;
      const side: Side | null = fl.buyPct >= 55 ? "bull" : fl.buyPct <= 45 ? "bear" : null;
      let pts = side ? 9 : 0;
      if (side && ((side === "bull" && fl.cvd10 > 0) || (side === "bear" && fl.cvd10 < 0))) pts += 6;
      parts.push({ name: "Order Flow", side, pts, max: 15, note: `buy share ${fl.buyPct}%, delta20 ${fl.sumD.toFixed(1)}, CVD10 ${fl.cvd10.toFixed(1)}` });
    } else {
      parts.push({ name: "Order Flow", side: null, pts: 0, max: 0, note: "no data for this symbol (not scored)" });
    }
  }

  const sum = (s: Side) => parts.filter((p) => p.side === s).reduce((t, p) => t + p.pts, 0);
  const bull = sum("bull"), bear = sum("bear");
  const lead: Side = bull >= bear ? "bull" : "bear";
  const maxTotal = parts.reduce((t, p) => t + p.max, 0) + (cx.ICT ? 5 : 0);
  let raw = Math.max(bull, bear) + (cx.ICT && kz ? 5 : 0);
  if (parts[0].side && parts[0].side !== lead && parts[0].pts >= 10) raw = Math.max(0, raw - 20);
  const score = Math.round((raw / Math.max(1, maxTotal)) * 100);
  const direction = score >= minScore && Math.abs(bull - bear) >= 0.15 * maxTotal ? (lead === "bull" ? "BUY" : "SELL") : "WAIT";
  const conflicts = parts.filter((p) => p.side && p.side !== lead && p.pts > 0).map((p) => `${p.name} → ${p.side}`);

  const text =
    `Engine verdict: ${direction} | score ${score}/100 (min ${minScore}) | bull ${bull} vs bear ${bear} (max ${maxTotal})\n` +
    `Enabled: ${Object.entries(cx).filter(([, v]) => v).map(([k]) => k).join(", ")}\n` +
    `Votes:\n${parts.map((p) => `- ${p.name}: ${p.side ?? "neutral"} ${p.pts}/${p.max} (${p.note})`).join("\n")}\n` +
    `${lines.join("\n")}\n` +
    `Conflicts: ${conflicts.join("; ") || "none"}`;

  return { direction, score, minScore, bull, bear, maxTotal, parts, conflicts, text };
}