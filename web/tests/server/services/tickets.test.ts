import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Sql } from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  billets,
  commandes,
  evenements,
  lignesBoisson,
} from "@/server/db/schema";
import {
  creerTestDb,
  fermerTestDb,
  nettoyerTestDb,
  type TestDb,
} from "@/server/db/test-utils/test-db";
import { hashPassword } from "@/server/services/auth";
import {
  ajouterTicketsBoisson,
  creerCommandeDepuisHelloAsso,
  creerCommandePermanence,
  creerCommandeSurPlace,
  invaliderBillet,
  listerAchatsSansBillet,
  listerBillets,
  listerScansEvenement,
  obtenirCommandeAvecBillets,
  obtenirStatsBillets,
  obtenirStatsEvenement,
  reactiverBillet,
  scannerBillet,
} from "@/server/services/tickets";
import { formatHeure } from "@/shared/lib/tickets";

describe("service tickets", () => {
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

  async function creerEvenement(nom = "Soirée de rentrée"): Promise<string> {
    const [evenement] = await db
      .insert(evenements)
      .values({
        nom,
        date: "2026-09-30",
        heure: "20:00:00",
        lieu: "Hangar",
        motDePasseHash: await hashPassword("hangar2026"),
      })
      .returning();
    return evenement.id;
  }

  /** Tickets boisson achetés par `commande` pour `billet` (même événement). */
  async function acheterBoisson(
    commande: { id: string; evenementId: string },
    billetId: string,
    quantite: number,
  ) {
    await db.insert(lignesBoisson).values({
      evenementId: commande.evenementId,
      commandeId: commande.id,
      billetId,
      quantite,
    });
  }

  describe("creerCommandePermanence", () => {
    it("crée une commande avec un billet par entrée demandée", async () => {
      const evenementId = await creerEvenement();

      const { commande, billets: nouveauxBillets } =
        await creerCommandePermanence(db, evenementId, {
          email: "sacha@etu-poly.fr",
          moyenPaiement: "especes",
          billets: [
            {
              nom: "Lemoine",
              prenom: "Sacha",
              cotisant: false,
              ticketsBoisson: 2,
            },
            {
              nom: "Lemoine",
              prenom: "Sacha",
              cotisant: false,
              ticketsBoisson: 0,
            },
          ],
        });

      expect(commande.origine).toBe("permanence");
      expect(commande.moyenPaiement).toBe("especes");
      expect(nouveauxBillets).toHaveLength(2);
      expect(nouveauxBillets[0].statut).toBe("non_scanne");
      expect(nouveauxBillets[0].code).not.toBe(nouveauxBillets[1].code);
      expect(new Set(nouveauxBillets.map((b) => b.ticketsBoisson))).toEqual(
        new Set([2, 0]),
      );
    });
  });

  describe("creerCommandeSurPlace", () => {
    it("crée des billets déjà scannés, sans email ni QR à envoyer", async () => {
      const evenementId = await creerEvenement();

      const { commande, billets: nouveauxBillets } =
        await creerCommandeSurPlace(db, evenementId, {
          moyenPaiement: "especes",
          billets: [
            {
              nom: "Lemoine",
              prenom: "Sacha",
              cotisant: false,
              ticketsBoisson: 1,
            },
            {
              nom: "Lemoine",
              prenom: "Sacha",
              cotisant: false,
              ticketsBoisson: 0,
            },
          ],
        });

      expect(commande.origine).toBe("sur_place");
      expect(commande.email).toBeNull();
      expect(commande.nom).toBe("Sacha Lemoine");
      expect(nouveauxBillets.map((b) => `${b.prenom} ${b.nom}`)).toEqual([
        "Sacha Lemoine",
        "Sacha Lemoine",
      ]);
      expect(nouveauxBillets).toHaveLength(2);
      for (const billet of nouveauxBillets) {
        expect(billet.statut).toBe("scanne");
        expect(billet.scanneA).toBeInstanceOf(Date);
      }
    });

    it("compte les entrées sur place dans l'affluence (billets scannés)", async () => {
      const evenementId = await creerEvenement();
      await creerCommandeSurPlace(db, evenementId, {
        moyenPaiement: "especes",
        billets: [
          {
            nom: "Lemoine",
            prenom: "Sacha",
            cotisant: false,
            ticketsBoisson: 0,
          },
          {
            nom: "Lemoine",
            prenom: "Sacha",
            cotisant: false,
            ticketsBoisson: 0,
          },
        ],
      });
      expect(await listerScansEvenement(db, evenementId)).toHaveLength(2);
    });
  });

  describe("creerCommandeDepuisHelloAsso", () => {
    it("crée une commande HelloAsso avec un billet par entrée du paiement", async () => {
      const evenementId = await creerEvenement();

      const {
        commande,
        billets: nouveauxBillets,
        dejaTraitee,
      } = await creerCommandeDepuisHelloAsso(db, evenementId, {
        nom: "Jean Dupont",
        email: "jean@etu-poly.fr",
        helloassoPaymentId: "hp-123",
        repas: [],
        billets: [
          {
            nom: "Lemoine",
            prenom: "Sacha",
            cotisant: false,
            ticketsBoisson: 2,
          },
        ],
      });

      expect(dejaTraitee).toBe(false);
      expect(commande.origine).toBe("helloasso");
      expect(commande.moyenPaiement).toBe("hello_asso");
      expect(commande.helloassoPaymentId).toBe("hp-123");
      expect(nouveauxBillets).toHaveLength(1);
      expect(nouveauxBillets[0].ticketsBoisson).toBe(2);
    });

    it("est idempotente : un même paiement rejoué ne crée pas de nouvelle commande", async () => {
      const evenementId = await creerEvenement();

      const premiere = await creerCommandeDepuisHelloAsso(db, evenementId, {
        nom: "Jean Dupont",
        email: "jean@etu-poly.fr",
        helloassoPaymentId: "hp-123",
        repas: [],
        billets: [
          {
            nom: "Lemoine",
            prenom: "Sacha",
            cotisant: false,
            ticketsBoisson: 2,
          },
        ],
      });

      const rejeu = await creerCommandeDepuisHelloAsso(db, evenementId, {
        nom: "Jean Dupont",
        email: "jean@etu-poly.fr",
        helloassoPaymentId: "hp-123",
        repas: [],
        billets: [
          {
            nom: "Lemoine",
            prenom: "Sacha",
            cotisant: false,
            ticketsBoisson: 2,
          },
        ],
      });

      expect(rejeu.dejaTraitee).toBe(true);
      expect(rejeu.commande.id).toBe(premiere.commande.id);
      expect(rejeu.billets).toHaveLength(1);

      const toutesLesCommandes = await db.select().from(commandes);
      expect(toutesLesCommandes).toHaveLength(1);
    });
  });

  describe("listerBillets", () => {
    it("groupe les billets par commande et filtre côté serveur par recherche et statut", async () => {
      const evenementId = await creerEvenement();

      const [commandeA] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      const [commandeB] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Léa Dupont",
          email: "lea@etu-poly.fr",
          origine: "helloasso",
          moyenPaiement: "hello_asso",
        })
        .returning();

      const [billetAAAA, , billetCCCC] = await db
        .insert(billets)
        .values([
          {
            evenementId: commandeA.evenementId,
            commandeId: commandeA.id,
            nom: "Lemoine",
            prenom: "Sacha",
            code: "AAAA",
            cotisant: true,
            statut: "non_scanne",
          },
          {
            evenementId: commandeA.evenementId,
            commandeId: commandeA.id,
            nom: "Petit",
            prenom: "Robin",
            code: "BBBB",
            statut: "invalide",
          },
          {
            evenementId: commandeB.evenementId,
            commandeId: commandeB.id,
            nom: "Dupont",
            prenom: "Léa",
            code: "CCCC",
            statut: "non_scanne",
          },
        ])
        .returning();
      await acheterBoisson(commandeA, billetAAAA.id, 1);
      await acheterBoisson(commandeB, billetCCCC.id, 3);

      const tous = await listerBillets(db, evenementId, {
        q: "",
        statut: "tous",
      });
      expect(tous).toHaveLength(3);
      expect(tous.find((b) => b.code === "AAAA")).toMatchObject({
        nom: "Lemoine",
        prenom: "Sacha",
        email: "sacha@etu-poly.fr",
        origine: "permanence",
        cotisant: true,
      });

      for (const q of ["léa", "dupont", "léa dupont", "lea@etu"]) {
        const trouves = await listerBillets(db, evenementId, {
          q,
          statut: "tous",
        });
        expect(trouves.map((b) => b.code)).toEqual(["CCCC"]);
      }

      const parStatut = await listerBillets(db, evenementId, {
        q: "",
        statut: "invalide",
      });
      expect(parStatut.map((b) => b.code)).toEqual(["BBBB"]);

      const triesParTickets = await listerBillets(db, evenementId, {
        q: "",
        statut: "tous",
        tri: "tickets_boisson",
        ordre: "desc",
      });
      expect(triesParTickets.map((b) => b.code)).toEqual([
        "CCCC",
        "AAAA",
        "BBBB",
      ]);

      const premierePage = await listerBillets(
        db,
        evenementId,
        { q: "", statut: "tous" },
        { page: 1, limit: 2 },
      );
      expect(premierePage).toHaveLength(2);
    });
  });

  describe("invaliderBillet / reactiverBillet", () => {
    it("ne change le statut que du billet visé, pas des autres billets de la commande", async () => {
      const evenementId = await creerEvenement();
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      const [billetA, billetB] = await db
        .insert(billets)
        .values([
          {
            evenementId: commande.evenementId,
            commandeId: commande.id,
            nom: "Martin",
            prenom: "Alix",
            code: "AAAA",
          },
          {
            evenementId: commande.evenementId,
            commandeId: commande.id,
            nom: "Martin",
            prenom: "Alix",
            code: "BBBB",
          },
        ])
        .returning();

      await invaliderBillet(db, billetA.id);

      const resultats = await listerBillets(db, evenementId, {
        q: "",
        statut: "tous",
      });
      const a = resultats.find((b) => b.id === billetA.id);
      const b = resultats.find((b) => b.id === billetB.id);
      expect(a?.statut).toBe("invalide");
      expect(b?.statut).toBe("non_scanne");

      await reactiverBillet(db, billetA.id);
      const apresReactivation = await listerBillets(db, evenementId, {
        q: "",
        statut: "tous",
      });
      expect(apresReactivation.find((b) => b.id === billetA.id)?.statut).toBe(
        "non_scanne",
      );
    });
  });

  describe("scannerBillet", () => {
    it("marque un billet non scanné comme scanné et retourne ses infos", async () => {
      const evenementId = await creerEvenement();
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      const [billet] = await db
        .insert(billets)
        .values({
          evenementId: commande.evenementId,
          commandeId: commande.id,
          nom: "Lemoine",
          prenom: "Sacha",
          code: "AAAA",
        })
        .returning();
      await acheterBoisson(commande, billet.id, 2);

      const resultat = await scannerBillet(db, evenementId, "AAAA");

      expect(resultat.type).toBe("valide");
      if (resultat.type !== "valide") throw new Error("type inattendu");
      // L'identité est celle du billet (la personne qui entre), pas celle de l'acheteur.
      expect(resultat.billet.prenom).toBe("Sacha");
      expect(resultat.billet.nom).toBe("Lemoine");
      expect(resultat.billet.ticketsBoisson).toBe(2);
      expect(resultat.billet.scanneA).not.toBeNull();

      const [ligne] = await db
        .select({ statut: billets.statut })
        .from(billets)
        .where(eq(billets.code, "AAAA"));
      expect(ligne.statut).toBe("scanne");
    });

    it("scan concurrent : un seul gagne 'valide', l'autre voit la vraie heure du scan gagnant", async () => {
      const evenementId = await creerEvenement();
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      await db.insert(billets).values({
        evenementId: commande.evenementId,
        commandeId: commande.id,
        nom: "Martin",
        prenom: "Alix",
        code: "AAAA",
      });

      const [a, b] = await Promise.all([
        scannerBillet(db, evenementId, "AAAA"),
        scannerBillet(db, evenementId, "AAAA"),
      ]);
      const [gagnant, perdant] = a.type === "valide" ? [a, b] : [b, a];

      expect(gagnant.type).toBe("valide");
      expect(perdant.type).toBe("deja_scanne");
      if (gagnant.type !== "valide" || perdant.type !== "deja_scanne") {
        throw new Error("type inattendu");
      }
      expect(perdant.billet.scanneA).not.toBeNull();
      expect(perdant.billet.scanneA).toBe(gagnant.billet.scanneA);
    });

    it("retourne 'déjà scanné' pour un billet déjà scanné, sans changer sa date de scan", async () => {
      const evenementId = await creerEvenement();
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      const premierScan = new Date("2026-09-30T20:00:00Z");
      await db.insert(billets).values({
        evenementId: commande.evenementId,
        commandeId: commande.id,
        nom: "Martin",
        prenom: "Alix",
        code: "AAAA",
        statut: "scanne",
        scanneA: premierScan,
      });

      const resultat = await scannerBillet(db, evenementId, "AAAA");

      expect(resultat.type).toBe("deja_scanne");
      if (resultat.type !== "deja_scanne") throw new Error("type inattendu");
      expect(resultat.billet.scanneA).toBe(formatHeure(premierScan));
    });

    it("retourne 'invalide' pour un billet invalidé", async () => {
      const evenementId = await creerEvenement();
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      await db.insert(billets).values({
        evenementId: commande.evenementId,
        commandeId: commande.id,
        nom: "Martin",
        prenom: "Alix",
        code: "AAAA",
        statut: "invalide",
      });

      const resultat = await scannerBillet(db, evenementId, "AAAA");

      expect(resultat.type).toBe("invalide");
    });

    it("retourne 'inconnu' pour un code qui ne correspond à aucun billet", async () => {
      const evenementId = await creerEvenement();

      const resultat = await scannerBillet(db, evenementId, "INEXISTANT");

      expect(resultat).toEqual({ type: "inconnu" });
    });

    it("traite le billet d'un autre événement comme inconnu, sans le marquer scanné", async () => {
      const evenementId = await creerEvenement("Soirée A");
      const autreId = await creerEvenement("Soirée B");
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId: autreId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();
      await db.insert(billets).values({
        evenementId: commande.evenementId,
        commandeId: commande.id,
        nom: "Martin",
        prenom: "Alix",
        code: "AAAA",
      });

      const resultat = await scannerBillet(db, evenementId, "AAAA");

      expect(resultat).toEqual({ type: "inconnu" });
      const [billet] = await db.select().from(billets);
      expect(billet.statut).toBe("non_scanne");
    });

    it("ne modifie que le billet scanné, pas les autres billets de la commande", async () => {
      const evenementId = await creerEvenement();
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      await db.insert(billets).values([
        {
          evenementId: commande.evenementId,
          commandeId: commande.id,
          nom: "Martin",
          prenom: "Alix",
          code: "AAAA",
        },
        {
          evenementId: commande.evenementId,
          commandeId: commande.id,
          nom: "Martin",
          prenom: "Alix",
          code: "BBBB",
        },
      ]);

      await scannerBillet(db, evenementId, "AAAA");

      const resultats = await listerBillets(db, evenementId, {
        q: "",
        statut: "tous",
      });
      const a = resultats.find((b) => b.code === "AAAA");
      const b = resultats.find((b) => b.code === "BBBB");
      expect(a?.statut).toBe("scanne");
      expect(b?.statut).toBe("non_scanne");
      expect(b?.scanneA).toBeNull();
    });
  });

  describe("obtenirCommandeAvecBillets", () => {
    it("retourne la commande et ses billets triés par création", async () => {
      const evenementId = await creerEvenement();
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      const [billetA, billetB] = await db
        .insert(billets)
        .values([
          {
            evenementId: commande.evenementId,
            commandeId: commande.id,
            nom: "Martin",
            prenom: "Alix",
            code: "AAAA",
          },
          {
            evenementId: commande.evenementId,
            commandeId: commande.id,
            nom: "Martin",
            prenom: "Alix",
            code: "BBBB",
          },
        ])
        .returning();
      await acheterBoisson(commande, billetA.id, 1);

      const resultat = await obtenirCommandeAvecBillets(db, commande.id);

      expect(resultat?.nom).toBe("Sacha Lemoine");
      expect(resultat?.billets.map((b) => b.id)).toEqual([
        billetA.id,
        billetB.id,
      ]);
      expect(resultat?.billets.map((b) => b.code)).toEqual(["AAAA", "BBBB"]);
    });

    it("retourne null si la commande n'existe pas", async () => {
      await creerEvenement();

      const resultat = await obtenirCommandeAvecBillets(db, randomUUID());

      expect(resultat).toBeNull();
    });
  });

  describe("obtenirStatsEvenement", () => {
    it("compte les billets vendus par origine, les entrées scannées et les tickets boisson, hors invalidés", async () => {
      const evenementId = await creerEvenement();
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      const [billetA, billetB, billetInvalide] = await db
        .insert(billets)
        .values([
          {
            evenementId: commande.evenementId,
            commandeId: commande.id,
            nom: "Martin",
            prenom: "Alix",
            code: "AAAA",
            statut: "scanne",
          },
          {
            evenementId: commande.evenementId,
            commandeId: commande.id,
            nom: "Martin",
            prenom: "Alix",
            code: "BBBB",
            statut: "non_scanne",
            cotisant: true,
          },
          {
            evenementId: commande.evenementId,
            commandeId: commande.id,
            nom: "Martin",
            prenom: "Alix",
            code: "CCCC",
            statut: "invalide",
          },
        ])
        .returning();
      await acheterBoisson(commande, billetA.id, 2);
      await acheterBoisson(commande, billetB.id, 1);
      // Les tickets d'un billet invalidé ne comptent pas.
      await acheterBoisson(commande, billetInvalide.id, 5);

      const [commandeHelloasso] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Alix Martin",
          email: "alix@etu-poly.fr",
          origine: "helloasso",
          moyenPaiement: "hello_asso",
          helloassoPaymentId: "hpid-stats",
        })
        .returning();
      const [billetHelloasso] = await db
        .insert(billets)
        .values({
          evenementId: commandeHelloasso.evenementId,
          commandeId: commandeHelloasso.id,
          nom: "Martin",
          prenom: "Alix",
          code: "DDDD",
          cotisant: true,
        })
        .returning();
      await acheterBoisson(commandeHelloasso, billetHelloasso.id, 1);

      const surPlace = await creerCommandeSurPlace(db, evenementId, {
        moyenPaiement: "especes",
        billets: [
          {
            nom: "Lemoine",
            prenom: "Sacha",
            cotisant: true,
            ticketsBoisson: 2,
          },
        ],
      });
      expect(surPlace.billets).toHaveLength(1);

      await expect(obtenirStatsEvenement(db, evenementId)).resolves.toEqual({
        billetsVendus: 4,
        billetsInvalides: 1,
        billetsPermanence: 2,
        billetsSurPlace: 1,
        billetsHelloasso: 1,
        cotisantsHelloasso: 1,
        cotisantsPermanence: 1,
        cotisantsSurPlace: 1,
        entreesScannees: 2,
        ticketsBoisson: 6,
        ticketsBoissonPermanence: 3,
        ticketsBoissonSurPlace: 2,
        moyensPaiement: expect.any(Object),
      });
    });

    it("liste les achats d'invité·es sans billet, filtrables par nom", async () => {
      const evenementId = await creerEvenement();
      const autreId = await creerEvenement("Autre");
      await ajouterTicketsBoisson(db, {
        evenementId,
        prenom: "Camille",
        nom: "Invitée",
        quantite: 2,
        moyenPaiement: "especes",
      });
      await ajouterTicketsBoisson(db, {
        evenementId: autreId,
        prenom: "Autre",
        nom: "Soirée",
        quantite: 1,
        moyenPaiement: "especes",
      });

      const achats = await listerAchatsSansBillet(db, evenementId);
      expect(achats).toHaveLength(1);
      expect(achats[0]).toMatchObject({
        nom: "Camille Invitée",
        quantite: 2,
        moyenPaiement: "especes",
      });
      await expect(
        listerAchatsSansBillet(db, evenementId, "zzz"),
      ).resolves.toEqual([]);
    });

    it("répartit billets et tickets boisson par moyen de paiement, invité·es sans billet compris", async () => {
      const evenementId = await creerEvenement();
      await creerCommandePermanence(db, evenementId, {
        email: "a@b.fr",
        moyenPaiement: "especes",
        billets: [
          { nom: "A", prenom: "A", cotisant: false, ticketsBoisson: 1 },
          { nom: "B", prenom: "B", cotisant: false, ticketsBoisson: 0 },
        ],
      });
      await creerCommandeSurPlace(db, evenementId, {
        moyenPaiement: "sumup",
        billets: [
          { nom: "C", prenom: "C", cotisant: false, ticketsBoisson: 0 },
        ],
      });
      await ajouterTicketsBoisson(db, {
        evenementId,
        prenom: "Invité",
        nom: "Sans-billet",
        quantite: 3,
        moyenPaiement: "virement",
      });

      const stats = await obtenirStatsEvenement(db, evenementId);
      expect(stats.moyensPaiement.especes).toEqual({
        billets: 2,
        ticketsBoisson: 1,
      });
      expect(stats.moyensPaiement.sumup).toEqual({
        billets: 1,
        ticketsBoisson: 0,
      });
      expect(stats.moyensPaiement.virement).toEqual({
        billets: 0,
        ticketsBoisson: 3,
      });
      expect(stats.ticketsBoisson).toBe(4);
      expect(stats.billetsVendus).toBe(3);
    });

    it("ne compte que les billets de l'événement demandé", async () => {
      const ancienId = await creerEvenement("Ancien");
      const autreId = await creerEvenement("Autre");
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId: ancienId,
          nom: "A",
          email: "a@b.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();
      await db.insert(billets).values({
        evenementId: commande.evenementId,
        commandeId: commande.id,
        nom: "Martin",
        prenom: "Alix",
        code: "OLD1",
      });

      await expect(obtenirStatsEvenement(db, autreId)).resolves.toMatchObject({
        billetsVendus: 0,
        ticketsBoisson: 0,
      });
      await expect(obtenirStatsEvenement(db, ancienId)).resolves.toMatchObject({
        billetsVendus: 1,
      });
    });
  });

  describe("obtenirStatsBillets", () => {
    it("compte le total et les billets scannés, indépendamment des filtres", async () => {
      const evenementId = await creerEvenement();
      const [commande] = await db
        .insert(commandes)
        .values({
          evenementId,
          nom: "Sacha Lemoine",
          email: "sacha@etu-poly.fr",
          origine: "permanence",
          moyenPaiement: "especes",
        })
        .returning();

      await db.insert(billets).values([
        {
          evenementId: commande.evenementId,
          commandeId: commande.id,
          nom: "Martin",
          prenom: "Alix",
          code: "AAAA",
          statut: "scanne",
        },
        {
          evenementId: commande.evenementId,
          commandeId: commande.id,
          nom: "Martin",
          prenom: "Alix",
          code: "BBBB",
          statut: "non_scanne",
        },
        {
          evenementId: commande.evenementId,
          commandeId: commande.id,
          nom: "Martin",
          prenom: "Alix",
          code: "CCCC",
          statut: "invalide",
        },
      ]);

      await expect(obtenirStatsBillets(db, evenementId)).resolves.toEqual({
        total: 3,
        scannes: 1,
      });
    });
  });
});
