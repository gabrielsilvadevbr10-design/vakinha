import { NextResponse } from "next/server";
import { getDonation, expireStaleDonations } from "@/lib/campaign";
import { getClientIP, checkRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";

/** GET /api/donations/:id — poll status */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ip = getClientIP(req);
  const rl = checkRateLimit(`status:${ip}`, { capacity: 120, refillPerMinute: 120 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Muitas requisições.", retryAfterSec: rl.retryAfterSec },
      { status: 429 },
    );
  }

  // Sweep stale PENDING donations periodically (cheap: bounded by rate limit)
  await expireStaleDonations();

  const { id } = await params;
  const donation = await getDonation(id);
  if (!donation) return NextResponse.json({ error: "Doação não encontrada" }, { status: 404 });
  return NextResponse.json(donation);
}
