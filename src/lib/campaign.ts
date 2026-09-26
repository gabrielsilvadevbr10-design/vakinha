import "server-only";
import { db } from "@/lib/db";
import { buildPixPayload, type PixKeyType } from "@/lib/pix";
import { randomUUID } from "crypto";

/**
 * The "Amora" campaign seed — written once on first API call.
 * In production, you'd seed this once at deploy time, or via admin panel.
 */
const AMORA_SEED = {
  slug: "amora-cancer",
  title: "Ajude a Amora a Vencer o Câncer",
  beneficiary: "Amora — gata laranja, 4 anos — São Paulo/SP",
  story:
    "Amora tem câncer e precisa de tratamento. Cada ajuda conta para a cirurgia, quimioterapia e exames que vão devolver o conforto e o brilho no olhar dela.",
  goalCents: 250_000, // R$ 2.500,00
  raisedCents: 17_500, // R$ 175,00 (7% da meta)
  donorCount: 187,
  imageUrl: "/amora_main.jpeg",
  imageSecondaryUrl: "/amora_secondary.jpeg",
  // Demo PIX key (sandbox). Replace with real merchant key for production.
  pixKey: "amora@ongparceira.org.br",
  pixKeyType: "EMAIL" as PixKeyType,
  pixOwnerName: "ONG Parceira Amora",
  city: "Sao Paulo",
  status: "ACTIVE",
};

export async function ensureCampaignSeeded() {
  let campaign = await db.campaign.findUnique({ where: { slug: AMORA_SEED.slug } });
  if (!campaign) {
    campaign = await db.campaign.create({ data: AMORA_SEED });
    console.log("[seed] Created Amora campaign:", campaign.id);
  }
  return campaign;
}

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

export async function getCampaignPublic(slug = AMORA_SEED.slug): Promise<CampaignPublicDTO | null> {
  const c = await ensureCampaignSeeded();
  const goalCents = c.goalCents || 1;
  const progressPct = Math.min(100, Math.round((c.raisedCents / goalCents) * 100));
  let daysRemaining: number | null = null;
  if (c.expiresAt) {
    daysRemaining = Math.max(0, Math.ceil((c.expiresAt.getTime() - Date.now()) / 86_400_000));
  }
  return {
    id: c.id,
    slug: c.slug,
    title: c.title,
    beneficiary: c.beneficiary,
    story: c.story,
    goalCents: c.goalCents,
    raisedCents: c.raisedCents,
    donorCount: c.donorCount,
    imageUrl: c.imageUrl,
    imageSecondaryUrl: c.imageSecondaryUrl,
    city: c.city,
    status: c.status,
    progressPct,
    daysRemaining,
  };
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
  const campaign = await db.campaign.findUnique({ where: { id: input.campaignId } });
  if (!campaign) throw new Error("Campanha não encontrada");
  if (campaign.status !== "ACTIVE") throw new Error("Campanha não está ativa");

  const externalRef = randomUUID().replace(/-/g, "").slice(0, 25).toUpperCase();

  const pixPayload = buildPixPayload({
    pixKey: campaign.pixKey,
    pixKeyType: campaign.pixKeyType as PixKeyType,
    merchantName: campaign.pixOwnerName,
    merchantCity: campaign.city ?? "Sao Paulo",
    amountBRL: input.amountBRL,
    externalRef,
  });

  const donation = await db.donation.create({
    data: {
      campaignId: campaign.id,
      donorName: input.donorName.slice(0, 80),
      donorEmail: input.donorEmail?.slice(0, 120) || null,
      amountCents: Math.round(input.amountBRL * 100),
      message: input.message?.slice(0, 200) || null,
      status: "PENDING",
      pixPayload,
      externalRef,
      anonymous: input.anonymous ?? false,
    },
  });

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
  const d = await db.donation.findUnique({ where: { id } });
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
    createdAt: d.createdAt.toISOString(),
    paidAt: d.paidAt ? d.paidAt.toISOString() : null,
    campaignId: d.campaignId,
  };
}

/**
 * Mark a donation as PAID. Called either by:
 *  - the simulated confirm endpoint (during demo)
 *  - the webhook /api/webhook/pix (real gateway in production)
 *
 * Idempotent: re-confirming a PAID donation is a no-op.
 */
export async function confirmDonation(donationId: string): Promise<{ status: string }> {
  const d = await db.donation.findUnique({ where: { id: donationId } });
  if (!d) throw new Error("Doação não encontrada");

  if (d.status === "PAID") return { status: "PAID" };
  if (d.status === "EXPIRED") throw new Error("Doação expirada");

  await db.donation.update({
    where: { id: donationId },
    data: { status: "PAID", paidAt: new Date() },
  });

  // Update campaign denormalized fields atomically
  await db.campaign.update({
    where: { id: d.campaignId },
    data: {
      raisedCents: { increment: d.amountCents },
      donorCount: { increment: 1 },
    },
  });

  return { status: "PAID" };
}

/**
 * Expire stale PENDING donations older than threshold.
 * PIX QR codes are typically valid for ~30 minutes in static mode,
 * but we expire the *payment intent* so the donor has to start fresh.
 */
export async function expireStaleDonations(maxAgeMin = 30) {
  const cutoff = new Date(Date.now() - maxAgeMin * 60_000);
  await db.donation.updateMany({
    where: { status: "PENDING", createdAt: { lt: cutoff } },
    data: { status: "EXPIRED", expiredAt: new Date() },
  });
}
