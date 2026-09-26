/**
 * One-off migration: update Amora campaign to new goal/raised values.
 *  - goal: R$ 2.500,00  (250_000 cents)
 *  - raised: R$ 175,00  (17_500 cents)
 * Idempotent: can be re-run safely.
 */
import { db } from "../src/lib/db";

async function main() {
  const slug = "amora-cancer";
  const existing = await db.campaign.findUnique({ where: { slug } });
  if (!existing) {
    console.log("Campanha não encontrada — nada a atualizar. Ela será re-seeded na próxima chamada da API.");
    return;
  }
  const updated = await db.campaign.update({
    where: { slug },
    data: {
      goalCents: 250_000,
      raisedCents: 17_500,
    },
  });
  console.log("Campanha atualizada:", {
    id: updated.id,
    slug: updated.slug,
    goalBRL: (updated.goalCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
    raisedBRL: (updated.raisedCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
    progress: `${Math.round((updated.raisedCents / updated.goalCents) * 100)}%`,
    donorCount: updated.donorCount,
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
