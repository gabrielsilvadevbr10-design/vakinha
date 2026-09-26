import { NextResponse } from "next/server";
import { confirmDonation } from "@/lib/campaign";

export const runtime = "nodejs";

/**
 * POST /api/webhook/pix — Receiver for real PIX gateway webhooks.
 *
 * Production checklist:
 *   - Verify signature header (e.g., X-Signature for Mercado Pago, etc.)
 *   - Match `externalRef` back to a Donation.externalRef
 *   - Only mark PAID if the gateway status is "approved"/"PAID"
 *   - Be idempotent (gateway may retry the same webhook multiple times)
 *
 * The body shape below is intentionally generic so it can be adapted to any
 * gateway. Replace the body parsing logic with your provider's spec.
 */
interface WebhookBody {
  externalRef?: string;
  donationId?: string;
  status?: string; // "PAID" | "PENDING" | "EXPIRED"
  amountCents?: number;
  signature?: string; // SHA-256 hex of the body, signed with your webhook secret
}

export async function POST(req: Request) {
  let body: WebhookBody;
  try {
    body = (await req.json()) as WebhookBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // ⚠️ Replace this with real signature verification in production.
  // Example using a constant-time compare against HMAC-SHA256.
  const expectedSecret = process.env.PIX_WEBHOOK_SECRET;
  if (!expectedSecret) {
    // Sandbox mode: accept all
    console.warn("[webhook] PIX_WEBHOOK_SECRET not set — accepting all (sandbox only)");
  } else if (body.signature !== expectedSecret) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const donationId = body.donationId;
  if (!donationId) return NextResponse.json({ error: "Missing donationId" }, { status: 400 });

  // Trust only confirmed PAID status from the gateway
  if (body.status !== "PAID") {
    return NextResponse.json({ ok: true, status: body.status });
  }

  try {
    await confirmDonation(donationId);
    return NextResponse.json({ ok: true, status: "PAID" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Webhook error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
