"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminActionClient } from "@/server/actions/safe-action";
import { db } from "@/server/db/client";
import { definirRepasServi } from "@/server/services/repas";

const repasServiSchema = z.object({
  repasId: z.string().uuid(),
  servi: z.boolean(),
});

export const definirRepasServiAction = adminActionClient
  .inputSchema(repasServiSchema)
  .action(async ({ parsedInput: { repasId, servi } }) => {
    await definirRepasServi(db, repasId, servi);
    revalidatePath("/admin/repas");
  });
