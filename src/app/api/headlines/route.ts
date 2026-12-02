import { NextResponse } from "next/server";
import { gate } from "@/lib/gate";
import { fetchHeadlines, keyOf, clampHours } from "@/lib/headlines";

// Cheap check (no AI): how many headlines, which sources work, and a key that changes when news changes.
export async function GET(req: Request) {
  const g = gate(req);
  if (g) return g;
  try {
    const hours = clampHours(new URL(req.url).searchParams.get("hours"));
    const { items, sources } = await fetchHeadlines(hours);
    return NextResponse.json({ count: items.length, key: keyOf(items), newest: items[0]?.time ?? 0, sources });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
