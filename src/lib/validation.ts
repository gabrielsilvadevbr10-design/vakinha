import { z } from "zod";

/** BRL amount validator: min R$ 1,00 — max R$ 50.000,00 */
export const donationAmountSchema = z
  .number()
  .refine((v) => !Number.isNaN(v) && v > 0, { message: "Informe um valor válido" })
  .refine((v) => v >= 1, { message: "Valor mínimo: R$ 1,00" })
  .refine((v) => v <= 50_000, { message: "Valor máximo por doação: R$ 50.000,00" });

/** Donor name: trim, max 80, no HTML */
export const donorNameSchema = z
  .string()
  .trim()
  .min(1, "Informe seu nome")
  .max(80, "Nome muito longo (máx 80 caracteres)")
  .refine((v) => !/[<>]/.test(v), "Caracteres HTML não permitidos no nome");

export const donorEmailSchema = z
  .string()
  .trim()
  .max(120)
  .email("E-mail inválido")
  .optional()
  .or(z.literal(""));

export const messageSchema = z
  .string()
  .trim()
  .max(200, "Mensagem muito longa (máx 200 caracteres)")
  .refine((v) => !/[<>]/.test(v), "Caracteres HTML não permitidos na mensagem")
  .optional()
  .or(z.literal(""));

/** Full create-donation request body */
export const createDonationSchema = z.object({
  campaignId: z.string().min(1),
  amountBRL: donationAmountSchema,
  donorName: donorNameSchema,
  donorEmail: donorEmailSchema,
  message: messageSchema,
  anonymous: z.boolean().default(false),
});

export type CreateDonationInput = z.infer<typeof createDonationSchema>;

/** Confirm donation (server-internal / simulated gateway only) */
export const confirmDonationSchema = z.object({
  // nothing — caller is the server
});
