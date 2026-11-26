// ============================================================
//  ROUTE - GERAÇÃO DE PIX (KoalaPay) — Next.js App Router
//  Arquivo: src/app/api/gerar-pix/route.ts
//
//  ⚠️ SUBSTITUIR o arquivo atual que está nesse mesmo caminho.
//  ⚠️ NÃO colocar em /api/gerar-pix.js (pasta raiz) — ali não funciona!
// ============================================================

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // 1) Só aceita POST (já garantido pelo nome da função, mas mantemos segurança)
  try {
    const body = await req.json();

    // 2) Pega os dados que vieram do front
    const {
      amount,        // valor em REAIS (ex: 25 ou 25.00)
      donorName,     // nome do doador
      name,          // fallback caso o front use "name"
      email,
      cpf,
      phone,
      metadata,
      postbackUrl,
    } = body || {};

    // 3) Validações
    const finalName = (donorName || name || "").toString().trim();
    if (!finalName) {
      return NextResponse.json({ error: "Informe seu nome." }, { status: 422 });
    }

    const amountBRL = Number(amount);
    if (!Number.isFinite(amountBRL) || amountBRL < 1) {
      return NextResponse.json(
        { error: "Valor mínimo da doação: R$ 1,00" },
        { status: 422 }
      );
    }
    if (amountBRL > 50000) {
      return NextResponse.json(
        { error: "Valor máximo por doação: R$ 50.000,00" },
        { status: 422 }
      );
    }

    const amountInCents = Math.round(amountBRL * 100);

    // 4) Credenciais
    const PUBLIC_KEY = process.env.KOALAPAY_PUBLIC_KEY;
    const SECRET_KEY = process.env.KOALAPAY_SECRET_KEY;

    if (!PUBLIC_KEY || !SECRET_KEY) {
      console.error("[koalapay] Credenciais KOALAPAY_PUBLIC_KEY / KOALAPAY_SECRET_KEY não configuradas");
      return NextResponse.json(
        { error: "Credenciais KoalaPay não configuradas no servidor." },
        { status: 500 }
      );
    }

    // 5) Basic Auth = Base64(PUBLIC_KEY:SECRET_KEY)
    const auth = Buffer.from(`${PUBLIC_KEY}:${SECRET_KEY}`).toString("base64");

    // 6) Payload exato que a doc do KoalaPay exige
    const payload: any = {
      payment_method: "pix",
      amount: amountInCents,
      customer: {
        name: finalName,
        email: email || "doador@vaquinha-amora.com",
        document: {
          type: "cpf",
          number: (cpf || "00000000000").replace(/\D/g, ""),
        },
        phone: phone || "5500000000000",
      },
      items: [
        {
          title: "Doação Campanha Amora",
          unit_price: amountInCents,
          quantity: 1,
          tangible: false,
          external_ref: "amora-" + Date.now(),
        },
      ],
      pix: { expires_in_days: 1 },
      metadata: metadata ? { campaign: "amora", note: String(metadata) } : { campaign: "amora" },
    };
    if (postbackUrl) payload.postback_url = String(postbackUrl);

    // 7) Chama o endpoint oficial
    const koalaRes = await fetch(
      "https://app.koalapag.com/api/v1/payment-transaction/create",
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          authorization: `Basic ${auth}`,
        },
        body: JSON.stringify(payload),
      }
    );

    const data = await koalaRes.json();

    // 8) Trata erro
    if (!koalaRes.ok || !data?.success) {
      console.error("[koalapay] Erro do gateway:", koalaRes.status, data);
      const msg =
        Array.isArray(data?.error_messages) && data.error_messages[0]
          ? data.error_messages[0]
          : data?.message || `KoalaPay respondeu HTTP ${koalaRes.status}.`;
      return NextResponse.json({ error: msg }, { status: koalaRes.status || 400 });
    }

    // 9) Sucesso — devolve pro front o que ele precisa
    // Mantém a MESMA estrutura de resposta que o front já esperava do Blackcat,
    // para não precisar mexer no front-end:
    //   { qrCodeDataUrl, pixCopiaECola, transactionId, status, invoiceUrl, amountBRL, donorName }
    const pix = data.data?.pix || {};
    const pixCopiaECola = pix.qr_code || null;

    if (!pixCopiaECola) {
      console.error("[koalapay] Resposta sem qr_code:", data);
      return NextResponse.json(
        { error: 'O gateway não retornou o código PIX "Copia e Cola".' },
        { status: 502 }
      );
    }

    // Gera QR Code como Data URL (igual ao Blackcat fazia)
    let qrCodeDataUrl: string | null = null;
    try {
      // Tenta usar o pacote qrcode se estiver instalado
      const QRCode = (await import("qrcode")).default;
      qrCodeDataUrl = await QRCode.toDataURL(pixCopiaECola, {
        margin: 1,
        width: 512,
        errorCorrectionLevel: "M",
        color: { dark: "#2b1f2a", light: "#ffffff" },
      });
    } catch {
      // Se o pacote qrcode não estiver instalado, retorna null
      // e o front gera o QR Code a partir do pixCopiaECola
      console.warn("[koalapay] Pacote 'qrcode' não instalado — front deve gerar o QR Code.");
    }

    return NextResponse.json(
      {
        qrCodeDataUrl,
        pixCopiaECola,
        transactionId: data.data?.id || "",
        status: data.data?.status || "PENDING",
        invoiceUrl: pix.url || null,
        amountBRL,
        donorName: finalName,
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error("[koalapay] Erro inesperado:", err);
    return NextResponse.json(
      { error: "Erro interno do servidor." },
      { status: 500 }
    );
  }
}

// Rejeita GET para evitar curiosos
export async function GET() {
  return NextResponse.json(
    { error: "Método não permitido. Use POST." },
    { status: 405 }
  );
}