import { NextResponse } from "next/server";
import { getCampaignPublic, ensureCampaignSeeded } from "@/lib/campaign";
import { getClientIP, checkRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";

/** GET /api/campaign?slug=amora-cancer */
export async function GET(req: Request) {
  const ip = getClientIP(req);
  const rl = checkRateLimit(`campaign:${ip}`, { capacity: 60, refillPerMinute: 60 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Muitas requisições. Tente novamente em breve.", retryAfterSec: rl.retryAfterSec },
      { status: 429 },
    );
  }

  await ensureCampaignSeeded();

  const url = new URL(req.url);
  const slug = url.searchParams.get("slug") ?? "amora-cancer";
  const campaign = await getCampaignPublic(slug);
  if (!campaign) return NextResponse.json({ error: "Campanha não encontrada" }, { status: 404 });
  return NextResponse.json(campaign);
}
