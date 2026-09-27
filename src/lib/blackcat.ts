import QRCode from "qrcode";

/**
 * URL base da API Blackcat.
 *
 * ⚠️ A variável de ambiente BLACKCAT_BASE_URL NUNCA deve estar vazia: se estiver
 * definida como string vazia ("") ou apenas com espaços, o template literal
 * `${BASE}/sales/create-sale` produz "/sales/create-sale" → fetch falha com
 * "Failed to parse URL". Por isso normalizamos aqui e fazemos fallback para o
 * endpoint oficial da Blackcat Pay.
 */
const RAW_BASE = (process.env.BLACKCAT_BASE_URL ?? "").trim();
const BLACKCAT_BASE_URL =
  RAW_BASE.replace(/\/+$/, "") || "https://api.blackcatpay.com.br/api";

const TIMEOUT_MS = Number(process.env.BLACKCAT_TIMEOUT_MS ?? 20000);

export interface CreatePixChargeInput {
  /** Valor em reais. Ex.: 25.5 */
  amountBRL: number;
  /** Nome do doador. */
  donorName: string;
  /** Metadados livres (ex.: id da doação, nome da campanha). */
  metadata?: string;
  /** URL para o webhook de mudança de status. */
  postbackUrl?: string;
  /** Dias para o PIX expirar. Default do gateway: 1. */
  expiresInDays?: number;
}

export interface CreatePixChargeResult {
  transactionId: string;
  status: string;
  /** Código "Copia e Cola" (BR Code) retornado pelo gateway. */
  pixCopiaECola: string;
  /** QR Code em PNG, como data URL. */
  qrCodeDataUrl: string;
  /** URL de checkout/boleto, quando o gateway fornecer. */
  invoiceUrl: string | null;
  /** Resposta bruta, para depuração. Nunca devolver ao cliente. */
  raw: unknown;
}

export class BlackcatError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "BlackcatError";
  }
}

/**
 * Percorre a resposta do gateway procurando o BR Code ("Copia e Cola").
 *
 * A documentação pública do Blackcat mostra o bloco `paymentData` truncado, sem
 * detailhar o nome do campo. Em vez de fixar um único nome e quebrar em silêncio
 * caso o gateway use outro, procuramos recursivamente pelo primeiro valor com
 * cara de PIX EMV (começa com "000201" ou contém a URL do BCB).
 */
export function extractPixCode(payload: unknown): string | null {
  const seen = new Set<unknown>();
  const queue: unknown[] = [payload];

  while (queue.length > 0) {
    const current = queue.shift();

    if (typeof current === "string") {
      const trimmed = current.trim();
      if (/^000201/.test(trimmed) || trimmed.includes("BR.GOV.BCB.PIX")) return trimmed;
      continue;
    }

    if (current && typeof current === "object" && !seen.has(current)) {
      seen.add(current);
      for (const value of Object.values(current as Record<string, unknown>)) {
        queue.push(value);
      }
    }
  }

  return null;
}

function readString(source: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

/** Gera o QR Code do BR Code como data URL PNG. */
export async function generateQrDataUrl(pixCopiaECola: string): Promise<string> {
  return QRCode.toDataURL(pixCopiaECola, {
    margin: 1,
    width: 512,
    errorCorrectionLevel: "M",
    color: { dark: "#2b1f2a", light: "#ffffff" },
  });
}

/**
 * Cria uma cobrança PIX no gateway Blackcat.
 *
 * A autenticação usa o header `X-API-Key` (conforme a documentação do gateway).
 * A chave vem de `BLACKCAT_PRIVATE_KEY` e nunca deve sair do servidor.
 */
export async function createPixCharge(
  input: CreatePixChargeInput,
): Promise<CreatePixChargeResult> {
  const apiKey = process.env.BLACKCAT_PRIVATE_KEY;

  if (!apiKey) {
    throw new BlackcatError(
      "BLACKCAT_PRIVATE_KEY não configurada no servidor.",
      500,
    );
  }

  const amountCents = Math.round(input.amountBRL * 100);
  if (!Number.isFinite(amountCents) || amountCents < 100) {
    throw new BlackcatError("Valor mínimo: R$ 1,00", 422);
  }

  const body: Record<string, unknown> = {
    amount: amountCents,
    paymentMethod: "PIX",
    pix: {
      expiresInDays: input.expiresInDays ?? 1,
    },
  };

  if (input.metadata) body.metadata = input.metadata;
  if (input.postbackUrl) body.postbackUrl = input.postbackUrl;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${BLACKCAT_BASE_URL}/sales/create-sale`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-API-Key": apiKey,
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "erro de rede";
    throw new BlackcatError(`Falha ao contatar o gateway Blackcat (${reason}).`, 502);
  } finally {
    clearTimeout(timer);
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    throw new BlackcatError(
      `Resposta inválida do gateway Blackcat (HTTP ${response.status}).`,
      502,
    );
  }

  if (!response.ok) {
    throw new BlackcatError(extractErrorMessage(parsed) ?? `Blackcat respondeu HTTP ${response.status}.`, response.status);
  }

  const envelope = (parsed ?? {}) as Record<string, unknown>;
  const data = (envelope.data ?? envelope.result ?? envelope) as Record<string, unknown>;

  const pixCopiaECola = extractPixCode(parsed);
  if (!pixCopiaECola) {
    throw new BlackcatError(
      "O gateway não retornou o código PIX \"Copia e Cola\".",
      502,
    );
  }

  return {
    transactionId: readString(data, "transactionId", "id", "saleId") ?? "",
    status: readString(data, "status") ?? "PENDING",
    pixCopiaECola,
    qrCodeDataUrl: await generateQrDataUrl(pixCopiaECola),
    invoiceUrl: readString(data, "invoiceUrl", "checkoutUrl", "paymentUrl"),
    raw: parsed,
  };
}

function extractErrorMessage(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== "object") return null;
  const source = parsed as Record<string, unknown>;
  const direct = readString(source, "message", "error", "errorMessage", "detail");
  if (direct) return direct;

  const errors = source.errors;
  if (Array.isArray(errors) && errors.length > 0 && typeof errors[0] === "object") {
    return readString(errors[0] as Record<string, unknown>, "message", "detail");
  }
  return null;
}
