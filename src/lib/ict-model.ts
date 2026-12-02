import type { Patterns } from "./snr-patterns";

export type Bar = { t: string; o: number; h: number; l: number; c: number };
export type Side = "BUY" | "SELL";
export type KeyLevel = { kind: "A" | "V" | "RBS" | "SBR" | "QM" | "TL"; side: Side; lo: number; hi: number; label: string };
export type ZoneType = "FVG" | "IFVG" | "OB" | "BPR" | "OTE";
export type Zone = { type: ZoneType; side: Side; lo: number; hi: number; t: string; fresh: boolean; barsAgo: number };
export type Cisd = { side: Side; level: number; t: string; barsAgo: number };
export type Sweep = { side: Side; level: number; t: string; barsAgo: number };
export type IctSetup = {
  side: Side; score: number; type: ZoneType; lo: number; hi: number;
  entry: number; sl: number; tp1: number | null; inZone: boolean; factors: string[];
};
export type IctResult = {
  keyLevels: KeyLevel[];
  zones: Zone[];
  cisd: Cisd[];
  sweeps: Sweep[];
  range: { hi: number; lo: number; eq: number; pd: "premium" | "discount" } | null;
  setups: IctSetup[];
};

type Pivot = { i: number; p: number; type: "H" | "L" };
type Fvg = { side: Side; lo: number; hi: number; i: number };

function pivots(cs: Bar[], L = 3, R = 3): Pivot[] {
  const out: Pivot[] = [];
  for (let i = L; i < cs.length - R; i++) {
    let isH = true;
    let isL = true;
    for (let k = 1; k <= L; k++) {
      if (cs[i - k].h >= cs[i].h) isH = false;
      if (cs[i - k].l <= cs[i].l) isL = false;
    }
    for (let k = 1; k <= R; k++) {
      if (cs[i + k].h > cs[i].h) isH = false;
      if (cs[i + k].l < cs[i].l) isL = false;
    }
    if (isH) out.push({ i, p: cs[i].h, type: "H" });
    if (isL) out.push({ i, p: cs[i].l, type: "L" });
  }
  return out;
}

function alternate(piv: Pivot[]): Pivot[] {
  const out: Pivot[] = [];
  for (const x of piv) {
    const last = out[out.length - 1];
    if (!last || last.type !== x.type) out.push(x);
    else if ((x.type === "H" && x.p > last.p) || (x.type === "L" && x.p < last.p)) out[out.length - 1] = x;
  }
  return out;
}

// ---------- Classic A / Classic V (peak / trough នៃ close ដែលមិនទាន់ត្រូវ break) ----------
function classicAV(cs: Bar[], tol: number, price: number): KeyLevel[] {
  const out: KeyLevel[] = [];
  const L = 3;
  const R = 3;
  for (let i = L; i < cs.length - R; i++) {
    let isA = true;
    let isV = true;
    for (let k = 1; k <= L; k++) {
      if (cs[i - k].c >= cs[i].c) isA = false;
      if (cs[i - k].c <= cs[i].c) isV = false;
    }
    for (let k = 1; k <= R; k++) {
      if (cs[i + k].c > cs[i].c) isA = false;
      if (cs[i + k].c < cs[i].c) isV = false;
    }
    const after = cs.slice(i + 1);
    if (isA && !after.some((x) => x.c > cs[i].c + tol * 0.25)) {
      out.push({ kind: "A", side: "SELL", lo: cs[i].c, hi: Math.max(cs[i].h, cs[i].c), label: "Classic A" });
    }
    if (isV && !after.some((x) => x.c < cs[i].c - tol * 0.25)) {
      out.push({ kind: "V", side: "BUY", lo: Math.min(cs[i].l, cs[i].c), hi: cs[i].c, label: "Classic V" });
    }
  }
  out.sort((x, y) => Math.abs((x.lo + x.hi) / 2 - price) - Math.abs((y.lo + y.hi) / 2 - price));
  const kept: KeyLevel[] = [];
  for (const k of out) {
    if (!kept.some((q) => q.kind === k.kind && Math.abs(q.lo - k.lo) <= tol)) kept.push(k);
  }
  return kept.slice(0, 6);
}

function keysFrom(av: KeyLevel[], pat: Patterns | null, tol: number): KeyLevel[] {
  const out: KeyLevel[] = [...av];
  if (pat) {
    for (const f of pat.flips) {
      out.push({ kind: f.kind, side: f.kind === "RBS" ? "BUY" : "SELL", lo: f.p - tol / 2, hi: f.p + tol / 2, label: f.kind });
    }
    for (const q of pat.qm) {
      out.push({ kind: "QM", side: q.side, lo: q.p - tol / 2, hi: q.p + tol / 2, label: `${q.side} QM` });
    }
    for (const t of pat.trends) {
      out.push({ kind: "TL", side: t.dir === "UP" ? "BUY" : "SELL", lo: t.now - tol / 2, hi: t.now + tol / 2, label: t.dir === "UP" ? "Trend line ↑" : "Trend line ↓" });
    }
  }
  return out;
}

// ---------- FVG / IFVG ----------
function findFvgs(cs: Bar[], minGap: number, from: number): Fvg[] {
  const out: Fvg[] = [];
  for (let i = Math.max(2, from); i < cs.length; i++) {
    if (cs[i].l - cs[i - 2].h > minGap) out.push({ side: "BUY", lo: cs[i - 2].h, hi: cs[i].l, i });
    if (cs[i - 2].l - cs[i].h > minGap) out.push({ side: "SELL", lo: cs[i].h, hi: cs[i - 2].l, i });
  }
  return out;
}

function fvgZones(cs: Bar[], list: Fvg[]): Zone[] {
  const n = cs.length;
  const out: Zone[] = [];
  for (const f of list) {
    const after = cs.slice(f.i + 1);
    const inv = f.side === "BUY" ? after.findIndex((x) => x.c < f.lo) : after.findIndex((x) => x.c > f.hi);
    if (inv < 0) {
      const tested = f.side === "BUY" ? after.some((x) => x.l <= f.hi) : after.some((x) => x.h >= f.lo);
      out.push({ type: "FVG", side: f.side, lo: f.lo, hi: f.hi, t: cs[f.i].t, fresh: !tested, barsAgo: n - 1 - f.i });
    } else {
      const j = f.i + 1 + inv;
      const rest = cs.slice(j + 1);
      const ns: Side = f.side === "BUY" ? "SELL" : "BUY";
      const dead = ns === "SELL" ? rest.some((x) => x.c > f.hi) : rest.some((x) => x.c < f.lo);
      if (dead) continue;
      const tested = ns === "SELL" ? rest.some((x) => x.h >= f.lo) : rest.some((x) => x.l <= f.hi);
      out.push({ type: "IFVG", side: ns, lo: f.lo, hi: f.hi, t: cs[j].t, fresh: !tested, barsAgo: n - 1 - j });
    }
  }
  return out;
}

// ---------- OB ----------
function findObs(cs: Bar[], a: number): Zone[] {
  const n = cs.length;
  const out: Zone[] = [];
  for (let i = Math.max(1, n - 80); i < n - 2; i++) {
    const c = cs[i];
    const nx = cs[i + 1];
    if (c.c < c.o && !(nx.c < nx.o)) {
      for (let j = i + 1; j <= Math.min(i + 2, n - 1); j++) {
        const d = cs[j];
        if (d.c > c.h && d.c - d.o >= a * 0.9) {
          const after = cs.slice(j + 1);
          if (!after.some((x) => x.c < c.l)) {
            out.push({ type: "OB", side: "BUY", lo: c.l, hi: c.h, t: c.t, fresh: !after.some((x) => x.l <= c.h), barsAgo: n - 1 - i });
          }
          break;
        }
      }
    }
    if (c.c > c.o && !(nx.c > nx.o)) {
      for (let j = i + 1; j <= Math.min(i + 2, n - 1); j++) {
        const d = cs[j];
        if (d.c < c.l && d.o - d.c >= a * 0.9) {
          const after = cs.slice(j + 1);
          if (!after.some((x) => x.c > c.h)) {
            out.push({ type: "OB", side: "SELL", lo: c.l, hi: c.h, t: c.t, fresh: !after.some((x) => x.h >= c.l), barsAgo: n - 1 - i });
          }
          break;
        }
      }
    }
  }
  return out;
}

// ---------- BPR (FVG ទល់មុខគ្នាត្រួតគ្នា) ----------
function findBprs(cs: Bar[], list: Fvg[], minSize: number): Zone[] {
  const n = cs.length;
  const out: Zone[] = [];
  const bulls = list.filter((f) => f.side === "BUY");
  const bears = list.filter((f) => f.side === "SELL");
  for (const u of bulls) {
    for (const d of bears) {
      const lo = Math.max(u.lo, d.lo);
      const hi = Math.min(u.hi, d.hi);
      if (hi - lo < minSize) continue;
      if (Math.abs(u.i - d.i) > 20) continue;
      const lastI = Math.max(u.i, d.i);
      const side: Side = u.i > d.i ? "BUY" : "SELL";
      const after = cs.slice(lastI + 1);
      const dead = side === "BUY" ? after.some((x) => x.c < lo) : after.some((x) => x.c > hi);
      if (dead) continue;
      const tested = side === "BUY" ? after.some((x) => x.l <= hi) : after.some((x) => x.h >= lo);
      out.push({ type: "BPR", side, lo, hi, t: cs[lastI].t, fresh: !tested, barsAgo: n - 1 - lastI });
    }
  }
  return out;
}

// ---------- OTE + Premium/Discount ----------
function oteAndRange(cs: Bar[], a: number, piv: Pivot[]): { ote: Zone | null; range: IctResult["range"] } {
  const n = cs.length;
  const price = cs[n - 1].c;
  const al = alternate(piv);
  let ote: Zone | null = null;
  let hi = Math.max(...cs.slice(-60).map((x) => x.h));
  let lo = Math.min(...cs.slice(-60).map((x) => x.l));

  if (al.length >= 2) {
    const p1 = al[al.length - 2];
    const p2 = al[al.length - 1];
    if (n - 1 - p2.i <= 80) {
      const later = cs.slice(p2.i + 1);
      if (p1.type === "L" && p2.type === "H") {
        const ext = Math.max(p2.p, ...later.map((x) => x.h));
        const r = ext - p1.p;
        if (r >= a * 1.5 && !later.some((x) => x.c < p1.p)) {
          hi = ext;
          lo = p1.p;
          ote = { type: "OTE", side: "BUY", lo: ext - 0.79 * r, hi: ext - 0.62 * r, t: cs[p2.i].t, fresh: true, barsAgo: n - 1 - p2.i };
        }
      } else if (p1.type === "H" && p2.type === "L") {
        const ext = Math.min(p2.p, ...later.map((x) => x.l));
        const r = p1.p - ext;
        if (r >= a * 1.5 && !later.some((x) => x.c > p1.p)) {
          hi = p1.p;
          lo = ext;
          ote = { type: "OTE", side: "SELL", lo: ext + 0.62 * r, hi: ext + 0.79 * r, t: cs[p2.i].t, fresh: true, barsAgo: n - 1 - p2.i };
        }
      }
    }
  }
  const eq = (hi + lo) / 2;
  return { ote, range: hi > lo ? { hi, lo, eq, pd: price >= eq ? "premium" : "discount" } : null };
}

// ---------- Liquidity sweep ----------
function findSweeps(cs: Bar[], piv: Pivot[]): Sweep[] {
  const n = cs.length;
  const out: Sweep[] = [];
  for (const p of piv) {
    if (p.i < n - 70) continue;
    for (let j = p.i + 1; j < n; j++) {
      const x = cs[j];
      if (p.type === "H") {
        if (x.c > p.p) break;
        if (x.h > p.p) {
          out.push({ side: "SELL", level: p.p, t: x.t, barsAgo: n - 1 - j });
          break;
        }
      } else {
        if (x.c < p.p) break;
        if (x.l < p.p) {
          out.push({ side: "BUY", level: p.p, t: x.t, barsAgo: n - 1 - j });
          break;
        }
      }
    }
  }
  return out.filter((s) => s.barsAgo <= 15).sort((x, y) => x.barsAgo - y.barsAgo).slice(0, 3);
}

// ---------- CISD ----------
function findCisd(cs: Bar[]): Cisd[] {
  const n = cs.length;
  const s0 = Math.max(0, n - 60);
  const runs: { dir: 1 | -1; s: number; e: number }[] = [];
  for (let i = s0; i < n; i++) {
    const d: 1 | -1 | 0 = cs[i].c > cs[i].o ? 1 : cs[i].c < cs[i].o ? -1 : 0;
    const last = runs[runs.length - 1];
    if (d === 0) {
      if (last) last.e = i;
      continue;
    }
    if (last && last.dir === d) last.e = i;
    else runs.push({ dir: d, s: i, e: i });
  }
  const out: Cisd[] = [];
  for (const r of runs) {
    if (r.e - r.s < 1) continue;
    const level = cs[r.s].o;
    for (let j = r.e + 1; j < n; j++) {
      if (r.dir === -1 && cs[j].c > level) {
        out.push({ side: "BUY", level, t: cs[j].t, barsAgo: n - 1 - j });
        break;
      }
      if (r.dir === 1 && cs[j].c < level) {
        out.push({ side: "SELL", level, t: cs[j].t, barsAgo: n - 1 - j });
        break;
      }
    }
  }
  return out.filter((c) => c.barsAgo <= 20).sort((x, y) => x.barsAgo - y.barsAgo).slice(0, 3);
}

export function analyzeIct(cs: Bar[], a: number, pat: Patterns | null): IctResult | null {
  if (cs.length < 40 || !(a > 0)) return null;
  const n = cs.length;
  const price = cs[n - 1].c;
  const tol = a * 0.5;

  const piv = pivots(cs, 3, 3);
  const av = classicAV(cs, tol, price);
  const keys = keysFrom(av, pat, tol);

  const fl = findFvgs(cs, a * 0.1, n - 80);
  const { ote, range } = oteAndRange(cs, a, piv);
  const dist = (z: Zone) => (price < z.lo ? z.lo - price : price > z.hi ? price - z.hi : 0);

  let zones: Zone[] = [...fvgZones(cs, fl), ...findObs(cs, a), ...findBprs(cs, fl, a * 0.1)];
  if (ote) zones.push(ote);
  zones = zones.sort((x, y) => dist(x) - dist(y) || x.barsAgo - y.barsAgo).slice(0, 14);

  const sweeps = findSweeps(cs, piv);
  const cisd = findCisd(cs);

  const BASE: Record<ZoneType, number> = { OB: 15, FVG: 10, IFVG: 12, BPR: 15, OTE: 10 };
  const setups: IctSetup[] = [];
  for (const z of zones) {
    if (dist(z) > 3 * a) continue;
    let score = BASE[z.type];
    const factors: string[] = [];
    const key = keys.find((k) => k.side === z.side && k.hi >= z.lo - tol * 0.5 && k.lo <= z.hi + tol * 0.5);
    if (key) {
      score += 25;
      factors.push(`${key.label} ត្រួតគ្នា`);
    }
    if (range && ((z.side === "BUY" && range.pd === "discount") || (z.side === "SELL" && range.pd === "premium"))) {
      score += 15;
      factors.push(z.side === "BUY" ? "Discount" : "Premium");
    }
    if (cisd.some((c) => c.side === z.side)) {
      score += 20;
      factors.push("CISD");
    }
    if (sweeps.some((s) => s.side === z.side)) {
      score += 15;
      factors.push("Liquidity sweep");
    }
    if (z.fresh) {
      score += 5;
      factors.push("Fresh");
    }
    const entry = z.side === "BUY" ? z.hi : z.lo;
    const sl = z.side === "BUY" ? z.lo - 0.25 * a : z.hi + 0.25 * a;
    const opp = keys.filter((k) => k.side !== z.side);
    const tp =
      z.side === "BUY"
        ? Math.min(...opp.filter((k) => k.lo > entry).map((k) => k.lo), Infinity)
        : Math.max(...opp.filter((k) => k.hi < entry).map((k) => k.hi), -Infinity);
    setups.push({
      side: z.side,
      score: Math.min(100, score),
      type: z.type,
      lo: z.lo,
      hi: z.hi,
      entry,
      sl,
      tp1: Number.isFinite(tp) ? tp : null,
      inZone: price >= z.lo && price <= z.hi,
      factors,
    });
  }
  setups.sort((x, y) => y.score - x.score);

  return { keyLevels: av, zones, cisd, sweeps, range, setups: setups.slice(0, 5) };
}

// ---------- អត្ថបទសម្រាប់ដាក់ក្នុង prompt របស់ AI ----------
const nf = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(2) : x.toFixed(5));

export function modelText(pat: Patterns | null, ict: IctResult | null, price: number): string {
  const L: string[] = [`Rule-based detector output on the entry timeframe (heuristics, not guarantees). Current price ${nf(price)}.`];
  let found = false;

  if (ict?.range) {
    found = true;
    L.push(`Dealing range ${nf(ict.range.lo)} - ${nf(ict.range.hi)}, equilibrium ${nf(ict.range.eq)}; price is in ${ict.range.pd.toUpperCase()}.`);
  }
  if (ict?.keyLevels.length) {
    found = true;
    L.push("Classic A/V key levels: " + ict.keyLevels.map((k) => `${k.label} ${nf(k.lo)}-${nf(k.hi)} (${k.side === "SELL" ? "resistance" : "support"})`).join("; "));
  }
  if (pat?.flips.length) {
    found = true;
    L.push("RBS/SBR: " + pat.flips.map((f) => `${f.kind} ${nf(f.p)} (${f.touches} touches, ${f.retested ? "retested" : "awaiting retest"}, ${f.barsAgo} bars ago)`).join("; "));
  }
  if (pat?.qm.length) {
    found = true;
    L.push("QM: " + pat.qm.map((q) => `${q.side} QM ${nf(q.p)}, head ${nf(q.head)} (${q.status})`).join("; "));
  }
  if (pat?.trends.length) {
    found = true;
    L.push("Trend lines: " + pat.trends.map((t) => `${t.dir === "UP" ? "ascending support" : "descending resistance"} now at ${nf(t.now)} (${t.touches} touches)`).join("; "));
  }
  if (ict?.zones.length) {
    found = true;
    L.push("PD arrays: " + ict.zones.map((z) => `${z.side} ${z.type} ${nf(z.lo)}-${nf(z.hi)} (${z.fresh ? "fresh" : "tested"}, ${z.barsAgo} bars ago)`).join("; "));
  }
  if (ict?.cisd.length) {
    found = true;
    L.push("CISD: " + ict.cisd.map((c) => `${c.side} CISD through ${nf(c.level)} (${c.barsAgo} bars ago)`).join("; "));
  }
  if (ict?.sweeps.length) {
    found = true;
    L.push("Liquidity sweeps: " + ict.sweeps.map((w) => `${w.side === "BUY" ? "sell-side liquidity (lows)" : "buy-side liquidity (highs)"} at ${nf(w.level)} swept, ${w.side} signal (${w.barsAgo} bars ago)`).join("; "));
  }
  if (ict?.setups.length) {
    found = true;
    L.push(
      "Ranked model setups (code score /100): " +
        ict.setups
          .map((s) => `${s.side} ${s.type} zone ${nf(s.lo)}-${nf(s.hi)}, entry ${nf(s.entry)}, sl ${nf(s.sl)}, tp1 ${s.tp1 == null ? "-" : nf(s.tp1)}, score ${s.score} [${s.factors.join(", ") || "no extra confluence"}]`)
          .join("; ")
    );
  }
  if (!found) L.push("Nothing detected.");
  return L.join("\n");
}
