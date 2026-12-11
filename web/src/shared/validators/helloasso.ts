import { z } from "zod";
import { permanenceBilletSchema } from "@/shared/validators/permanence";

export const helloassoCommandeSchema = z.object({
  /** Nom complet de la personne qui a payé. */
  nom: z.string().trim().min(1, "Le nom est requis."),
  email: z
    .string()
    .trim()
    .min(1, "L'email est requis.")
    .email("Email invalide."),
  billets: z.array(permanenceBilletSchema),
  /** Repas Club Kouizine, au nom de la personne qui mange. */
  repas: z.array(
    z.object({
      nom: z.string().trim().min(1),
      prenom: z.string().trim().min(1),
    }),
  ),
  helloassoPaymentId: z
    .string()
    .trim()
    .min(1, "Le paiement HelloAsso est requis."),
});

export type HelloassoCommandeInput = z.infer<typeof helloassoCommandeSchema>;
