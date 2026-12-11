import { and, asc, eq, isNull } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type * as schema from "@/server/db/schema";
import { billets, lignesRepas } from "@/server/db/schema";
import { formatHeure } from "@/shared/lib/tickets";
import type { RepasAdmin } from "@/shared/lib/types";

type Db = PostgresJsDatabase<typeof schema>;

/** Les repas d'un événement, par nom. */
export async function listerRepas(
  db: Db,
  evenementId: string,
): Promise<RepasAdmin[]> {
  const lignes = await db
    .select({
      id: lignesRepas.id,
      nom: lignesRepas.nom,
      prenom: lignesRepas.prenom,
      serviA: lignesRepas.serviA,
      billetStatut: billets.statut,
    })
    .from(lignesRepas)
    .leftJoin(billets, eq(billets.id, lignesRepas.billetId))
    .where(eq(lignesRepas.evenementId, evenementId))
    .orderBy(asc(lignesRepas.nom), asc(lignesRepas.prenom));

  return lignes.map((l) => ({
    id: l.id,
    nom: l.nom,
    prenom: l.prenom,
    aBillet: l.billetStatut != null && l.billetStatut !== "invalide",
    serviA: l.serviA ? formatHeure(l.serviA) : null,
  }));
}

/** Marque un repas comme remis (ou annule la remise). Un repas déjà servi garde son heure. */
export async function definirRepasServi(
  db: Db,
  repasId: string,
  servi: boolean,
): Promise<void> {
  await db
    .update(lignesRepas)
    .set({ serviA: servi ? new Date() : null })
    .where(
      servi
        ? and(eq(lignesRepas.id, repasId), isNull(lignesRepas.serviA))
        : eq(lignesRepas.id, repasId),
    );
}
