export type Bar = { t: string; o: number; h: number; l: number; c: number };
type Pivot = { i: number; t: string; p: number; type: "H" | "L" };

export type FlipLevel = { kind: "RBS" | "SBR"; p: number; touches: number; retested: boolean; barsAgo: number };
export type QM = { side: "BUY" | "SELL"; p: number; head: number; t: string; status: "waiting" | "tested" };
export type Trend = { dir: "UP" | "DOWN"; a: { t: string; p: number }; b: { t: string; p: number }; now: number; touches: number };
export type Patterns = { flips: FlipLevel[]; qm: QM[]; trends: Trend[] };

function findPivots(cs: Bar[], L = 3, R = 3): Pivot[] {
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
    if (isH) out.push({ i, t: cs[i].t, p: cs[i].h, type: "H" });
    if (isL) out.push({ i, t: cs[i].t, p: cs[i].l, type: "L" });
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

// RBS / SBR: level ដែលត្រូវ break ដោយ close ហើយប្តូរតួនាទី
function findFlips(cs: Bar[], piv: Pivot[], tol: number): FlipLevel[] {
  const sorted = [...piv].sort((a, b) => a.p - b.p);
  const groups: Pivot[][] = [];
  for (const x of sorted) {
    const g = groups[groups.length - 1];
    if (g && x.p - g[g.length - 1].p <= tol) g.push(x);
    else groups.push([x]);
  }

  const out: FlipLevel[] = [];
  for (const g of groups) {
    if (g.length < 2) continue;
    const p = g.reduce((s, x) => s + x.p, 0) / g.length;
    const start = Math.min(...g.map((x) => x.i));

    let side = 0;
    let flipIdx = -1;
    let flipDir = 0;
    for (let i = start; i < cs.length; i++) {
      const c = cs[i].c;
      const s = c > p + tol * 0.25 ? 1 : c < p - tol * 0.25 ? -1 : 0;
      if (s !== 0) {
        if (side !== 0 && s !== side) {
          flipIdx = i;
          flipDir = s;
        }
        side = s;
      }
    }
    if (flipIdx < 0) continue;

    const after = cs.slice(flipIdx + 1);
    if (flipDir === 1) {
      out.push({
        kind: "RBS",
        p,
        touches: g.length,
        retested: after.some((x) => x.l <= p + tol && x.c >= p - tol),
        barsAgo: cs.length - 1 - flipIdx,
      });
    } else {
      out.push({
        kind: "SBR",
        p,
        touches: g.length,
        retested: after.some((x) => x.h >= p - tol && x.c <= p + tol),
        barsAgo: cs.length - 1 - flipIdx,
      });
    }
  }
  return out.sort((a, b) => a.barsAgo - b.barsAgo).slice(0, 4);
}

// QM (Quasimodo)
function findQM(cs: Bar[], alt: Pivot[], tol: number): QM[] {
  const out: QM[] = [];
  for (let k = 0; k + 3 < alt.length; k++) {
    const a = alt[k];
    const b = alt[k + 1];
    const c = alt[k + 2];
    const d = alt[k + 3];
    const after = cs.slice(d.i + 1);

    // SELL: H1 -> L1 -> HH -> LL (break L1). level = H1
    if (a.type === "H" && c.p > a.p && d.p < b.p) {
      if (after.some((x) => x.c > c.p)) continue;
      out.push({ side: "SELL", p: a.p, head: c.p, t: a.t, status: after.some((x) => x.h >= a.p - tol) ? "tested" : "waiting" });
    }
    // BUY: L1 -> H1 -> LL -> HH (break H1). level = L1
    if (a.type === "L" && c.p < a.p && d.p > b.p) {
      if (after.some((x) => x.c < c.p)) continue;
      out.push({ side: "BUY", p: a.p, head: c.p, t: a.t, status: after.some((x) => x.l <= a.p + tol) ? "tested" : "waiting" });
    }
  }
  return out.slice(-3).reverse();
}

// Trend line
function findTrends(cs: Bar[], piv: Pivot[], tol: number): Trend[] {
  const out: Trend[] = [];
  const lastI = cs.length - 1;

  for (const type of ["L", "H"] as const) {
    const pts = piv.filter((x) => x.type === type).slice(-6);
    let best: Trend | null = null;
    let bestScore = -1;

    for (let x = 0; x < pts.length - 1; x++) {
      for (let y = x + 1; y < pts.length; y++) {
        const a = pts[x];
        const b = pts[y];
        if (b.i === a.i) continue;
        const slope = (b.p - a.p) / (b.i - a.i);
        if (type === "L" && slope <= 0) continue;
        if (type === "H" && slope >= 0) continue;

        let ok = true;
        for (let i = a.i; i <= lastI; i++) {
          const v = a.p + slope * (i - a.i);
          if (type === "L" ? cs[i].c < v - tol * 0.5 : cs[i].c > v + tol * 0.5) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;

        let touches = 0;
        for (const q of pts) {
          if (q.i >= a.i && Math.abs(q.p - (a.p + slope * (q.i - a.i))) <= tol * 0.5) touches++;
        }
        const score = touches * 100000 + b.i;
        if (score > bestScore) {
          bestScore = score;
          best = {
            dir: type === "L" ? "UP" : "DOWN",
            a: { t: a.t, p: a.p },
            b: { t: b.t, p: b.p },
            now: a.p + slope * (lastI - a.i),
            touches,
          };
        }
      }
    }
    if (best) out.push(best);
  }
  return out;
}

export function analyzePatterns(cs: Bar[], atr: number): Patterns {
  if (cs.length < 30 || !(atr > 0)) return { flips: [], qm: [], trends: [] };
  const tol = atr * 0.5;
  const piv = findPivots(cs, 3, 3);
  const alt = alternate(piv);
  return {
    flips: findFlips(cs, piv, tol),
    qm: findQM(cs, alt, tol),
    trends: findTrends(cs, piv, tol),
  };
}
