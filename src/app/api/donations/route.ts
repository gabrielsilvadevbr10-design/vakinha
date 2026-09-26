import { NextResponse } from "next/server";
import { createDonation } from "@/lib/campaign";
import { createDonationSchema } from "@/lib/validation";
import { getClientIP, checkRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";

/** POST /api/donations — create a new PIX donation intent */
export async function POST(req: Request) {
  const ip = getClientIP(req);
  const rl = checkRateLimit(`create-donation:${ip}`, { capacity: 10, refillPerMinute: 10 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Muitas doações em sequência. Aguarde e tente novamente.", retryAfterSec: rl.retryAfterSec },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const parsed = createDonationSchema.safeParse(body);
  if (!parsed.success) {
    const firstErr = parsed.error.issues[0];
    return NextResponse.json(
      { error: firstErr?.message ?? "Dados inválidos", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 422 },
    );
  }

  try {
    const result = await createDonation(parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro ao criar doação";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
