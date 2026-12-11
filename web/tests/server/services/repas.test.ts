import type { Sql } from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  billets,
  commandes,
  evenements,
  lignesRepas,
} from "@/server/db/schema";
import {
  creerTestDb,
  fermerTestDb,
  nettoyerTestDb,
  type TestDb,
} from "@/server/db/test-utils/test-db";
import { hashPassword } from "@/server/services/auth";
import { definirRepasServi, listerRepas } from "@/server/services/repas";

describe("service repas", () => {
  let db: TestDb;
  let client: Sql;

  beforeAll(async () => {
    ({ db, client } = await creerTestDb());
  });
  afterEach(async () => {
    await nettoyerTestDb(db);
  });
  afterAll(async () => {
    await fermerTestDb(client);
  });

  async function preparer() {
    const [evenement] = await db
      .insert(evenements)
      .values({
        nom: "Poly",
        date: "2026-12-11",
        heure: "20:00:00",
        lieu: "Hangar",
        motDePasseHash: await hashPassword("x"),
      })
      .returning();
    const [commande] = await db
      .insert(commandes)
      .values({
        evenementId: evenement.id,
        nom: "Acheteuse",
        origine: "helloasso",
        moyenPaiement: "hello_asso",
      })
      .returning();
    const [billet] = await db
      .insert(billets)
      .values({
        evenementId: evenement.id,
        commandeId: commande.id,
        nom: "Martin",
        prenom: "Léa",
        code: "ABC123DEF4",
      })
      .returning();
    const base = { evenementId: evenement.id, commandeId: commande.id };
    const [avecBillet, sansBillet] = await db
      .insert(lignesRepas)
      .values([
        { ...base, billetId: billet.id, nom: "Martin", prenom: "Léa" },
        { ...base, billetId: null, nom: "Durand", prenom: "Zoé" },
      ])
      .returning();
    return { evenement, billet, avecBillet, sansBillet };
  }

  it("liste les repas par nom, avec la présence d'un billet valide", async () => {
    const { evenement } = await preparer();

    const repas = await listerRepas(db, evenement.id);

    expect(repas.map((r) => [r.nom, r.aBillet, r.serviA])).toEqual([
      ["Durand", false, null],
      ["Martin", true, null],
    ]);
  });

  it("un billet invalidé ne compte plus comme billet", async () => {
    const { evenement, billet } = await preparer();
    await db.update(billets).set({ statut: "invalide" });

    const repas = await listerRepas(db, evenement.id);

    expect(repas.find((r) => r.nom === "Martin")?.aBillet).toBe(false);
    expect(billet.id).toBeDefined();
  });

  it("marque un repas servi puis annule", async () => {
    const { evenement, avecBillet } = await preparer();

    await definirRepasServi(db, avecBillet.id, true);
    const servi = (await listerRepas(db, evenement.id)).find(
      (r) => r.id === avecBillet.id,
    );
    expect(servi?.serviA).toMatch(/^\d{2}h\d{2}$/);

    await definirRepasServi(db, avecBillet.id, false);
    const annule = (await listerRepas(db, evenement.id)).find(
      (r) => r.id === avecBillet.id,
    );
    expect(annule?.serviA).toBeNull();
  });

  it("garde l'heure d'origine quand on re-sert un repas déjà servi", async () => {
    const { avecBillet } = await preparer();
    await definirRepasServi(db, avecBillet.id, true);
    const [avant] = await db.select().from(lignesRepas);

    await definirRepasServi(db, avecBillet.id, true);
    const lignes = await db.select().from(lignesRepas);
    const apres = lignes.find((l) => l.id === avant.id);

    expect(apres?.serviA).toEqual(avant.serviA);
  });
});
