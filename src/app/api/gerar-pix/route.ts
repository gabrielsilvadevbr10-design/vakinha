import { NextResponse } from "next/server";
import { z } from "zod";
import { createPixCharge, BlackcatError } from "@/lib/blackcat";
import { getClientIP, checkRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";

const bodySchema = z.object({
  amountBRL: z
    .number()
    .refine((v) => !Number.isNaN(v) && v >= 1, { message: "Valor mínimo: R$ 1,00" })
    .refine((v) => v <= 50_000, { message: "Valor máximo por doação: R$ 50.000,00" }),
  donorName: z
    .string()
    .trim()
    .min(1, "Informe seu nome")
    .max(80, "Nome muito longo (máx 80 caracteres)"),
  metadata: z.string().trim().max(200).optional(),
});

/**
 * POST /api/gerar-pix — gera uma cobrança PIX no gateway Blackcat.
 *
 * O body aceito é { amountBRL, donorName } e devolve
 * { qrCodeDataUrl, pixCopiaECola, transactionId, status }.
 */
export async function POST(req: Request) {
  const ip = getClientIP(req);
  const rl = checkRateLimit(`gerar-pix:${ip}`, { capacity: 10, refillPerMinute: 10 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Muitas gerações em sequência. Aguarde e tente novamente.", retryAfterSec: rl.retryAfterSec },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dados inválidos" },
      { status: 422 },
    );
  }

  try {
    const charge = await createPixCharge(parsed.data);
    return NextResponse.json(
      {
        qrCodeDataUrl: charge.qrCodeDataUrl,
        pixCopiaECola: charge.pixCopiaECola,
        transactionId: charge.transactionId,
        status: charge.status,
        invoiceUrl: charge.invoiceUrl,
        amountBRL: parsed.data.amountBRL,
        donorName: parsed.data.donorName,
      },
      { status: 201 },
    );
  } catch (err) {
    console.error("[gerar-pix] Erro ao gerar cobrança PIX:", err);
    const message =
      err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 200 });
  }
}
