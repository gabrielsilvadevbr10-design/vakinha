/**
 * api/gerar-pix.js — Serverless Function (formato Vercel/Node) para gerar cobrança
 * PIX no gateway Blackcat.
 *
 * ATENÇÃO — leia antes de usar:
 *
 * Este projeto é um app Next.js (App Router). Na Vercel, um app Next.js é
 * compilado pelo Next, e rotas são resolvidas por `src/app/api/**/route.ts`.
 * A pasta `api/` na raiz NÃO vira função serverless automaticamente nesse
 * cenário, e este arquivo não será servido em produção por este projeto.
 *
 * A rota que realmente funciona no app é `src/app/api/gerar-pix/route.ts`.
 * Este arquivo existe para cenários de deploy fora do Next (projeto Node puro,
 * export estático de serverless functions) e para servir de referência.
 *
 * Contrato:
 *   Request : POST { "amountBRL": 25, "donorName": "Maria" }
 *   Response: 201 { qrCodeDataUrl, pixCopiaECola, transactionId, status, invoiceUrl }
 *             4xx/5xx { error }
 *
 * Env:
 *   BLACKCAT_PRIVATE_KEY  (obrigatória, apenas servidor — header X-API-Key)
 *   BLACKCAT_BASE_URL     (opcional, default https://api.blackcatpay.com.br/api)
 *   BLACKCAT_TIMEOUT_MS   (opcional, default 20000)
 */

const QRCode = require("qrcode");

const RAW_BASE = (process.env.BLACKCAT_BASE_URL || "").trim();
const BASE_URL = RAW_BASE.replace(/\/+$/, "") || "https://api.blackcatpay.com.br/api";
const TIMEOUT_MS = Number(process.env.BLACKCAT_TIMEOUT_MS || 20000);

/**
 * Procura recursivamente o BR Code na resposta do gateway. A documentação do
 * Blackcat mostra o bloco `paymentData` truncado, então em vez de fixar um nome
 * de campo aceitamos o primeiro valor com cara de PIX EMV.
 */
function extractPixCode(payload) {
  const seen = new Set();
  const queue = [payload];

  while (queue.length > 0) {
    const current = queue.shift();

    if (typeof current === "string") {
      const trimmed = current.trim();
      if (/^000201/.test(trimmed) || trimmed.includes("BR.GOV.BCB.PIX")) return trimmed;
      continue;
    }

    if (current && typeof current === "object" && !seen.has(current)) {
      seen.add(current);
      queue.push(...Object.values(current));
    }
  }

  return null;
}

function readString(source, keys) {
  if (!source || typeof source !== "object") return null;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

function extractErrorMessage(parsed) {
  const direct = readString(parsed, ["message", "error", "errorMessage", "detail"]);
  if (direct) return direct;
  if (parsed && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
    return readString(parsed.errors[0], ["message", "detail"]);
  }
  return null;
}

async function handle(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido. Use POST." });
  }

  const apiKey = process.env.BLACKCAT_PRIVATE_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "BLACKCAT_PRIVATE_KEY não configurada no servidor." });
  }

  const body = typeof req.body === "string" ? safeJson(req.body) : req.body;
  if (!body || typeof body !== "object") {
    return res.status(400).json({ error: "JSON inválido" });
  }

  const amountBRL = Number(body.amountBRL);
  if (!Number.isFinite(amountBRL) || amountBRL < 1) {
    return res.status(422).json({ error: "Valor mínimo: R$ 1,00" });
  }
  if (amountBRL > 50000) {
    return res.status(422).json({ error: "Valor máximo por doação: R$ 50.000,00" });
  }

  const donorName = String(body.donorName ?? "").trim();
  if (!donorName) {
    return res.status(422).json({ error: "Informe seu nome" });
  }

  const payload = {
    amount: Math.round(amountBRL * 100),
    paymentMethod: "PIX",
    pix: { expiresInDays: 1 },
  };
  if (body.metadata) payload.metadata = String(body.metadata);
  if (body.postbackUrl) payload.postbackUrl = String(body.postbackUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let upstream;
  try {
    upstream = await fetch(`${BASE_URL}/sales/create-sale`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-API-Key": apiKey,
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "erro de rede";
    return res.status(502).json({ error: `Falha ao contatar o gateway Blackcat (${reason}).` });
  } finally {
    clearTimeout(timer);
  }

  const rawText = await upstream.text();
  let parsed = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    return res.status(502).json({ error: `Resposta inválida do gateway Blackcat (HTTP ${upstream.status}).` });
  }

  if (!upstream.ok) {
    return res
      .status(upstream.status)
      .json({ error: extractErrorMessage(parsed) || `Blackcat respondeu HTTP ${upstream.status}.` });
  }

  const envelope = parsed && typeof parsed === "object" ? parsed : {};
  const data = envelope.data || envelope.result || envelope;

  const pixCopiaECola = extractPixCode(parsed);
  if (!pixCopiaECola) {
    return res.status(502).json({ error: 'O gateway não retornou o código PIX "Copia e Cola".' });
  }

  const qrCodeDataUrl = await QRCode.toDataURL(pixCopiaECola, {
    margin: 1,
    width: 512,
    errorCorrectionLevel: "M",
    color: { dark: "#2b1f2a", light: "#ffffff" },
  });

  return res.status(201).json({
    qrCodeDataUrl,
    pixCopiaECola,
    transactionId: readString(data, ["transactionId", "id", "saleId"]) || "",
    status: readString(data, ["status"]) || "PENDING",
    invoiceUrl: readString(data, ["invoiceUrl", "checkoutUrl", "paymentUrl"]),
    amountBRL,
    donorName,
  });
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

module.exports = handle;
module.exports.extractPixCode = extractPixCode;
