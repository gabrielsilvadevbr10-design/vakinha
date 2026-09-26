import { NextResponse } from "next/server";
import { confirmDonation } from "@/lib/campaign";
import { getClientIP, checkRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";

/**
 * POST /api/donations/:id/confirm — SIMULATED payment confirmation.
 *
 * ⚠️ DEMO ONLY. In production this would be invoked by a server-to-server
 * webhook from your PIX gateway (Mercado Pago, PagSeguro, Stone, etc.),
 * with signature verification on the inbound webhook payload.
 *
 * To wire up a real gateway:
 *   1. Replace this endpoint's body with the gateway's webhook handler.
 *   2. Verify the gateway's signature using your webhook secret.
 *   3. Confirm the donation only if the gateway reports "PAID".
 *
 * For this sandbox, we let the donor simulate the confirmation themselves
 * so they can experience the full flow without real money.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ip = getClientIP(req);
  const rl = checkRateLimit(`confirm:${ip}`, { capacity: 5, refillPerMinute: 5 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Muitas confirmações. Aguarde.", retryAfterSec: rl.retryAfterSec },
      { status: 429 },
    );
  }

  const { id } = await params;
  try {
    const result = await confirmDonation(id);
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro ao confirmar";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
