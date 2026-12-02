import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { gate } from "@/lib/gate";
import { fetchHeadlines, clampHours } from "@/lib/headlines";

export const maxDuration = 90;

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = process.env.HEADLINES_MODEL || "claude-sonnet-5-5";
const FALLBACK = "claude-sonnet-5-5";

const SYSTEM = `You are a macro news-desk analyst for gold (XAUUSD) and USD traders. You receive a numbered list of recent headlines (newest first), each with its age in minutes and source.
Pick ONLY the headlines that can move USD or gold over the next hours: Fed/FOMC and other central banks and rate expectations; US data (CPI, jobs, GDP, PMI, retail sales); Treasury yields and the dollar; tariffs and trade; sanctions; wars and geopolitical shocks; safe-haven flows; central-bank or ETF gold buying and selling; US fiscal or political shocks; large risk-on / risk-off events.
Ignore company earnings, stock picking, crypto, lifestyle, opinion without new information, and duplicates of the same story (keep the newest or most informative).
For each pick return: n (its number), impact ("high"|"medium"|"low"), gold ("bullish"|"bearish"|"neutral") and usd ("bullish"|"bearish"|"neutral") meaning the likely effect on that asset, urgency ("breaking" only if age is 30 minutes or less AND the story is market-moving, otherwise "recent" or "background"), and reason: one short Khmer sentence explaining the mechanism.
Be honest: old stories are probably already priced in, so mark them low. Never add facts that are not in the headline text.
Then summarise: goldBias ("bullish"|"bearish"|"neutral"|"mixed") for the next 1-3 hours, usdBias (same values), topDriver (short Khmer phrase), alertLevel ("none"|"watch"|"alert"; "alert" only if at least one breaking high-impact pick exists), confidence (0-70), and advice (Khmer, 1-2 practical sentences, for example wait, reduce size, avoid new trades).
Return ONLY valid JSON, no markdown:
{"picks":[{"n":1,"impact":"high","gold":"bullish","usd":"bearish","urgency":"breaking","reason":"text"}],"summary":{"goldBias":"mixed","usdBias":"neutral","topDriver":"text","alertLevel":"none","confidence":40,"advice":"text"}}`;

async function callClaude(user: string) {
  const go = async (model: string, effort: boolean) => {
    const params: any = { model, max_tokens: 8000, system: SYSTEM, messages: [{ role: "user", content: user }] };
    if (effort) params.output_config = { effort: process.env.HEADLINES_EFFORT || "medium" };
    const msg: any = await client.messages.create(params, { timeout: 75000 });
    return msg.content.map((b: any) => (b.type === "text" ? b.text : "")).join("");
  };
  try {
    return { text: await go(MODEL, true), model: MODEL };
  } catch {
    return { text: await go(FALLBACK, false), model: FALLBACK };
  }
}

const oneOf = (v: any, list: string[], d: string) => (list.includes(v) ? v : d);

export async function POST(req: Request) {
  const g = gate(req);
  if (g) return g;
  const t0 = Date.now();
  try {
    const body = await req.json().catch(() => ({}));
    const hours = clampHours(String(body?.hours ?? "3"));
    const { items, sources } = await fetchHeadlines(hours);
    if (!items.length) {
      return NextResponse.json(
        { error: "មិនមានចំណងជើងពីប្រភពណាមួយទេ។ " + sources.map((s) => `${s.name}: ${s.ok ? "ok" : s.error}`).join(" | ") },
        { status: 502 }
      );
    }
    const list = items.slice(0, 60);
    const nowMs = Date.now();
    const user =
      `Now (UTC): ${new Date(nowMs).toISOString()}\nHeadlines, newest first:\n` +
      list.map((h, i) => `${i + 1}. [${Math.max(0, Math.round((nowMs - h.time) / 60000))} min ago] ${h.title} (${h.source})`).join("\n");

    const out = await callClaude(user);
    const m = out.text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error("AI មិនបានឆ្លើយជា JSON");
    const a = JSON.parse(m[0]);

    const used = new Set<number>();
    const picks = (Array.isArray(a.picks) ? a.picks : [])
      .map((p: any) => {
        const n = Number(p?.n);
        if (!Number.isInteger(n) || n < 1 || n > list.length || used.has(n)) return null;
        used.add(n);
        const h = list[n - 1];
        return {
          n, id: h.id, title: h.title, link: h.link, source: h.source, time: h.time,
          impact: oneOf(p.impact, ["high", "medium", "low"], "low"),
          gold: oneOf(p.gold, ["bullish", "bearish", "neutral"], "neutral"),
          usd: oneOf(p.usd, ["bullish", "bearish", "neutral"], "neutral"),
          urgency: oneOf(p.urgency, ["breaking", "recent", "background"], "background"),
          reason: String(p.reason || "").slice(0, 300),
        };
      })
      .filter(Boolean);

    // A "breaking" label is only trusted for fresh items (the model is not allowed to invent urgency).
    picks.forEach((p: any) => {
      if (p.urgency === "breaking" && nowMs - p.time > 35 * 60000) p.urgency = "recent";
    });

    const s = a.summary || {};
    const hasBreaking = picks.some((p: any) => p.urgency === "breaking" && p.impact === "high");
    let alertLevel = oneOf(s.alertLevel, ["none", "watch", "alert"], "none");
    if (alertLevel === "alert" && !hasBreaking) alertLevel = "watch";

    return NextResponse.json({
      picks,
      summary: {
        goldBias: oneOf(s.goldBias, ["bullish", "bearish", "neutral", "mixed"], "neutral"),
        usdBias: oneOf(s.usdBias, ["bullish", "bearish", "neutral", "mixed"], "neutral"),
        topDriver: String(s.topDriver || "").slice(0, 200),
        alertLevel,
        confidence: Math.max(0, Math.min(70, Math.round(Number(s.confidence) || 0))),
        advice: String(s.advice || "").slice(0, 400),
      },
      meta: { model: out.model, seconds: Math.round((Date.now() - t0) / 100) / 10, scanned: list.length, sources },
      at: new Date().toISOString(),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
