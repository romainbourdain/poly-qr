CREATE TABLE "lignes_repas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"evenement_id" uuid NOT NULL,
	"commande_id" uuid NOT NULL,
	"billet_id" uuid,
	"nom" text NOT NULL,
	"prenom" text NOT NULL,
	"servi_a" timestamp with time zone,
	"cree_a" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lignes_repas" ADD CONSTRAINT "lignes_repas_commande_evenement_fk" FOREIGN KEY ("commande_id","evenement_id") REFERENCES "public"."commandes"("id","evenement_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lignes_repas" ADD CONSTRAINT "lignes_repas_billet_evenement_fk" FOREIGN KEY ("billet_id","evenement_id") REFERENCES "public"."billets"("id","evenement_id") ON DELETE no action ON UPDATE no action;