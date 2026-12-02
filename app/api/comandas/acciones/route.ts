import { z } from "zod";
import { ErrorDeAcceso, sesionActual } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/comandas";
import { AccionComandaSchema, ejecutarAccionComanda } from "@/lib/cuentas";
import { rechazarPeticionAjena } from "@/lib/peticion";

/** Acciones sobre una comanda ya enviada: lista, reimprimir, cancelar. */
export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });

  const parsed = AccionComandaSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos", detalle: z.flattenError(parsed.error) }, { status: 400 });
  }
  try {
    return Response.json({ comanda: ejecutarAccionComanda(parsed.data, yo) });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    // PIN del supervisor incorrecto o bloqueado. No es 401: la sesión de quien pide sigue bien.
    if (e instanceof ErrorDeAcceso) return Response.json({ error: e.message, autorizacion: true }, { status: e.status === 429 ? 429 : 403 });
    console.error("[comandas/acciones] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
