// ============================================================
//  WEBHOOK - KoalaPay → atualiza a vaquinha quando Pix é pago
//  Arquivo: src/app/api/webhook/route.ts
// ============================================================

import { NextResponse } from "next/server";
import { confirmDonation } from "@/lib/campaign";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  console.log("[koalapay-webhook] Recebido:", JSON.stringify(body));

  // KoalaPay usa PascalCase. Aceita os 2 formatos por segurança.
  const transactionId =
    body.Id || body.id || body.transactionId || body.transaction_id;
  const status = body.Status || body.status || "";

  if (!transactionId) {
    console.warn("[koalapay-webhook] Webhook sem Id da transação");
    return NextResponse.json(
      { error: "Missing transaction Id" },
      { status: 400 }
    );
  }

  // Só confirma se realmente foi PAGO
  if (status !== "PAID") {
    console.log(`[koalapay-webhook] Status "${status}" — ignorando (só PAID confirma)`);
    return NextResponse.json({ ok: true, status });
  }

  // 1) Tenta pegar donationId direto do body
  let donationId: string | undefined = body.donationId;

  // 2) Se não veio, consulta a API do KoalaPay para ler o metadata
  if (!donationId) {
    try {
      donationId = await fetchDonationIdFromKoala(transactionId);
    } catch (err) {
      console.error("[koalapay-webhook] Erro ao consultar KoalaPay:", err);
      return NextResponse.json(
        { error: "Erro ao consultar transação no KoalaPay" },
        { status: 500 }
      );
    }
  }

  if (!donationId) {
    console.error(`[koalapay-webhook] donationId não encontrado para transação ${transactionId}`);
    return NextResponse.json(
      { error: "donationId não encontrado no metadata da transação" },
      { status: 422 }
    );
  }

  // 3) Confirma a doação (atualiza barra de progresso, contagem, etc.)
  try {
    await confirmDonation(donationId);
    console.log(`[koalapay-webhook] Doação ${donationId} confirmada com sucesso`);
    return NextResponse.json({ ok: true, status: "PAID", donationId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Webhook error";
    console.error("[koalapay-webhook] Erro ao confirmar doação:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

async function fetchDonationIdFromKoala(
  transactionId: string
): Promise<string | undefined> {
  const PUBLIC_KEY = process.env.KOALAPAY_PUBLIC_KEY;
  const SECRET_KEY = process.env.KOALAPAY_SECRET_KEY;

  if (!PUBLIC_KEY || !SECRET_KEY) {
    throw new Error(
      "Credenciais KOALAPAY_PUBLIC_KEY / KOALAPAY_SECRET_KEY não configuradas"
    );
  }

  const auth = Buffer.from(`${PUBLIC_KEY}:${SECRET_KEY}`).toString("base64");

  const res = await fetch(
    `https://app.koalapag.com/api/v1/payment-transaction/info/${transactionId}`,
    {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Basic ${auth}`,
      },
    }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`KoalaPay info retornou HTTP ${res.status}: ${text}`);
  }

  const json = await res.json();
  const data = json.data || json;

  let metadata = data.metadata;
  if (typeof metadata === "string") {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      metadata = {};
    }
  }

  return (
    metadata?.donationId ||
    metadata?.donation_id ||
    metadata?.externalRef ||
    undefined
  );
}

export async function GET() {
  return NextResponse.json(
    { error: "Método não permitido. Use POST." },
    { status: 405 }
  );
}