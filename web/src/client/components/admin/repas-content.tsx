"use client";

import { useState, useTransition } from "react";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { definirRepasServiAction } from "@/server/actions/repas";
import { GENERIC_SERVER_ERROR } from "@/shared/lib/form-errors";
import { nomComplet, normaliser } from "@/shared/lib/tickets";
import type { RepasAdmin } from "@/shared/lib/types";

/** Repas du Club Kouizine : on y valide que la personne a bien pris le sien. */
export function RepasContent({ repas }: { repas: RepasAdmin[] }) {
  const [recherche, setRecherche] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, startTransition] = useTransition();

  const servis = repas.filter((r) => r.serviA).length;
  const terme = normaliser(recherche);
  const affiches = repas.filter(
    (r) => !terme || normaliser(nomComplet(r.prenom, r.nom)).includes(terme),
  );

  function basculer(r: RepasAdmin) {
    setErreur(null);
    startTransition(async () => {
      const result = await definirRepasServiAction({
        repasId: r.id,
        servi: !r.serviA,
      });
      if (result?.serverError || result?.validationErrors) {
        setErreur(result.serverError ?? GENERIC_SERVER_ERROR);
      }
    });
  }

  return (
    <div className="flex flex-col gap-4 px-4 py-6 sm:gap-5 sm:px-6 sm:py-8 md:px-9">
      <div className="flex flex-col gap-1">
        <h1 className="font-display font-extrabold text-[24px] tracking-tight sm:text-[30px]">
          Repas Club Kouizine
        </h1>
        <div className="text-[14px] text-muted">
          {servis} repas servi{servis > 1 ? "s" : ""} sur {repas.length}
        </div>
      </div>

      <Input
        type="search"
        value={recherche}
        onChange={(e) => setRecherche(e.target.value)}
        placeholder="Rechercher un nom ou un prénom"
        aria-label="Rechercher un repas"
        className="sm:max-w-sm"
      />

      {erreur && (
        <div role="alert" className="font-semibold text-[13px] text-bad">
          {erreur}
        </div>
      )}

      {affiches.length === 0 ? (
        <div className="rounded-2xl border border-line bg-ink-2 px-6 py-8 text-center text-[14px] text-muted">
          {repas.length === 0 ? "Aucun repas." : "Aucun repas ne correspond."}
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nom</TableHead>
              <TableHead>Billet</TableHead>
              <TableHead>Repas</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {affiches.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-semibold">
                  {nomComplet(r.prenom, r.nom)}
                </TableCell>
                <TableCell>
                  {r.aBillet ? (
                    <Badge variant="good">Billet</Badge>
                  ) : (
                    <Badge variant="warn">Sans billet</Badge>
                  )}
                </TableCell>
                <TableCell>
                  {r.serviA ? (
                    <Badge variant="good">Servi à {r.serviA}</Badge>
                  ) : (
                    <Badge>À servir</Badge>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant={r.serviA ? "secondary" : "primary"}
                    disabled={enCours}
                    onClick={() => basculer(r)}
                  >
                    {r.serviA ? "Annuler" : "Marquer servi"}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
