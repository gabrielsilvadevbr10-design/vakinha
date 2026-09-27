import "server-only";
import { buildPixPayload, type PixKeyType } from "@/lib/pix";
import { randomUUID } from "crypto";

/**
 * Camada de dados estática — SEM banco de dados.
 *
 * A campanha é um objeto fixo no código. As doações ficam em um Map na memória
 * do processo, o que basta para o fluxo de PIX funcionar em um servidor único.
 *
 * ⚠️ Limitações do armazenamento em memória (importante para deploy):
 *   - A lista reinicia a cada cold start / restart da instância na Vercel.
 *   - Não é compartilhada entre réplicas: duas instâncias não enxergam as
 *     doações uma da outra.
 *   - O polling de status em /api/donations/:id pode voltar 404 se a instância
 *     foi reiniciada entre "Gerar PIX" e a consulta.
 *
 * Para produção com múltiplas instâncias, troque os Maps abaixo por um
 * armazenamento externo (Vercel KV/Redis, Postgres, etc.) mantendo as mesmas
 * assinaturas de função.
 */

export interface CampaignStatic {
  id: string;
  slug: string;
  title: string;
  beneficiary: string;
  story: string;
  goalCents: number;
  raisedCents: number;
  donorCount: number;
  imageUrl: string | null;
  imageSecondaryUrl: string | null;
  pixKey: string;
  pixKeyType: PixKeyType;
  pixOwnerName: string;
  city: string;
  status: string;
  /** Data de encerramento da campanha (ISO). null = sem prazo. */
  expiresAt: string | null;
}

/** Campanha "Amora" — valores fixos, editáveis diretamente aqui. */
export const AMORA_CAMPAIGN: CampaignStatic = {
  id: "amora-cancer",
  slug: "amora-cancer",
  title: "Ajude a Amora a Vencer o Câncer",
  beneficiary: "Amora — gata laranja, 4 anos — São Paulo/SP",
  story:
    "Amora tem câncer e precisa de tratamento. Cada ajuda conta para a cirurgia, quimioterapia e exames que vão devolver o conforto e o brilho no olhar dela.",
  goalCents: 240_000, // R$ 2.400,00
  raisedCents: 40_200, // R$ 402,00
  donorCount: 187,
  imageUrl: "/amora_main.jpeg",
  imageSecondaryUrl: "/amora_secondary.jpeg",
  // Chave PIX de destino (fallback quando o gateway Blackcat não responde).
  pixKey: "amora@ongparceira.org.br",
  pixKeyType: "EMAIL",
  pixOwnerName: "ONG Parceira Amora",
  city: "Sao Paulo",
  status: "ACTIVE",
  expiresAt: null,
};

export interface CampaignPublicDTO {
  id: string;
  slug: string;
  title: string;
  beneficiary: string;
  story: string;
  goalCents: number;
  raisedCents: number;
  donorCount: number;
  imageUrl: string | null;
  imageSecondaryUrl: string | null;
  city: string | null;
  status: string;
  progressPct: number; // 0..100
  daysRemaining: number | null;
}

/** Mantido por compatibilidade: a campanha agora é estática, nada é criado. */
export async function ensureCampaignSeeded(): Promise<CampaignStatic> {
  return AMORA_CAMPAIGN;
}

export async function getCampaignPublic(
  slug = AMORA_CAMPAIGN.slug,
): Promise<CampaignPublicDTO | null> {
  if (slug !== AMORA_CAMPAIGN.slug) return null;

  const goalCents = AMORA_CAMPAIGN.goalCents || 1;
  const progressPct = Math.min(
    100,
    Math.round((AMORA_CAMPAIGN.raisedCents / goalCents) * 100),
  );

  let daysRemaining: number | null = null;
  if (AMORA_CAMPAIGN.expiresAt) {
    const end = new Date(AMORA_CAMPAIGN.expiresAt).getTime();
    daysRemaining = Math.max(0, Math.ceil((end - Date.now()) / 86_400_000));
  }

  return {
    id: AMORA_CAMPAIGN.id,
    slug: AMORA_CAMPAIGN.slug,
    title: AMORA_CAMPAIGN.title,
    beneficiary: AMORA_CAMPAIGN.beneficiary,
    story: AMORA_CAMPAIGN.story,
    goalCents: AMORA_CAMPAIGN.goalCents,
    raisedCents: AMORA_CAMPAIGN.raisedCents,
    donorCount: AMORA_CAMPAIGN.donorCount,
    imageUrl: AMORA_CAMPAIGN.imageUrl,
    imageSecondaryUrl: AMORA_CAMPAIGN.imageSecondaryUrl,
    city: AMORA_CAMPAIGN.city,
    status: AMORA_CAMPAIGN.status,
    progressPct,
    daysRemaining,
  };
}

// ---------------------------------------------------------------------------
// Doações — store em memória
// ---------------------------------------------------------------------------

export interface DonationRecord {
  id: string;
  campaignId: string;
  donorName: string;
  amountCents: number;
  message: string | null;
  status: string; // PENDING | PAID | EXPIRED
  pixPayload: string;
  externalRef: string;
  anonymous: boolean;
  createdAt: string; // ISO
  paidAt: string | null;
}

// Sobrevive ao hot reload do Next.js em desenvolvimento.
const globalStore = globalThis as unknown as { __amoraDonations?: Map<string, DonationRecord> };
const DONATIONS: Map<string, DonationRecord> = (globalStore.__amoraDonations ??= new Map());

/** Zera as doações. Usado por testes; não é exposto em rota. */
export function __resetDonations() {
  DONATIONS.clear();
}

export interface CreateDonationResult {
  donationId: string;
  externalRef: string;
  pixPayload: string; // BR Code string (caller renders as QR)
  amountBRL: number;
}

export async function createDonation(input: {
  campaignId: string;
  amountBRL: number;
  donorName: string;
  donorEmail?: string;
  message?: string;
  anonymous?: boolean;
}): Promise<CreateDonationResult> {
  if (input.campaignId !== AMORA_CAMPAIGN.id) throw new Error("Campanha não encontrada");
  if (AMORA_CAMPAIGN.status !== "ACTIVE") throw new Error("Campanha não está ativa");

  const externalRef = randomUUID().replace(/-/g, "").slice(0, 25).toUpperCase();

  const pixPayload = buildPixPayload({
    pixKey: AMORA_CAMPAIGN.pixKey,
    pixKeyType: AMORA_CAMPAIGN.pixKeyType,
    merchantName: AMORA_CAMPAIGN.pixOwnerName,
    merchantCity: AMORA_CAMPAIGN.city,
    amountBRL: input.amountBRL,
    externalRef,
  });

  const donation: DonationRecord = {
    id: randomUUID(),
    campaignId: AMORA_CAMPAIGN.id,
    donorName: input.donorName.slice(0, 80),
    amountCents: Math.round(input.amountBRL * 100),
    message: input.message?.slice(0, 200) || null,
    status: "PENDING",
    pixPayload,
    externalRef,
    anonymous: input.anonymous ?? false,
    createdAt: new Date().toISOString(),
    paidAt: null,
  };

  DONATIONS.set(donation.id, donation);

  return {
    donationId: donation.id,
    externalRef,
    pixPayload,
    amountBRL: input.amountBRL,
  };
}

export interface DonationPublicDTO {
  id: string;
  status: string;
  amountCents: number;
  donorName: string;
  anonymous: boolean;
  message: string | null;
  pixPayload: string;
  externalRef: string;
  createdAt: string;
  paidAt: string | null;
  campaignId: string;
}

export async function getDonation(id: string): Promise<DonationPublicDTO | null> {
  const d = DONATIONS.get(id);
  if (!d) return null;
  return {
    id: d.id,
    status: d.status,
    amountCents: d.amountCents,
    donorName: d.anonymous ? "Anônimo" : d.donorName,
    anonymous: d.anonymous,
    message: d.message,
    pixPayload: d.pixPayload,
    externalRef: d.externalRef,
    createdAt: d.createdAt,
    paidAt: d.paidAt,
    campaignId: d.campaignId,
  };
}

/**
 * Marca uma doação como PAID. Chamado por:
 *  - /api/donations/:id/confirm (simulação de demo)
 *  - /api/webhook/pix (gateway real)
 *
 * Idempotente: re-confirmar uma doação já PAID não faz nada.
 */
export async function confirmDonation(donationId: string): Promise<{ status: string }> {
  const d = DONATIONS.get(donationId);
  if (!d) throw new Error("Doação não encontrada");

  if (d.status === "PAID") return { status: "PAID" };
  if (d.status === "EXPIRED") throw new Error("Doação expirada");

  d.status = "PAID";
  d.paidAt = new Date().toISOString();

  return { status: "PAID" };
}

/**
 * Expira doações PENDING mais antigas que o limite.
 * QR PIX dinâmico costuma valer ~30 minutos.
 */
export async function expireStaleDonations(maxAgeMin = 30): Promise<number> {
  const cutoff = Date.now() - maxAgeMin * 60_000;
  let expired = 0;

  for (const d of DONATIONS.values()) {
    if (d.status === "PENDING" && new Date(d.createdAt).getTime() < cutoff) {
      d.status = "EXPIRED";
      expired += 1;
    }
  }

  return expired;
}
