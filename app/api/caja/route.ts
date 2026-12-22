import { connection } from "next/server";
import { z } from "zod";
import { sesionActual, type Empleado } from "@/lib/auth";
import { AccionCajaSchema, ejecutarAccionCaja, estadoCaja } from "@/lib/caja";
import { ErrorDeNegocio } from "@/lib/comandas";
import { cuentaPorId } from "@/lib/cuentas";
import { rechazarPeticionAjena } from "@/lib/peticion";

async function exigirCaja(): Promise<Empleado | Response> {
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "caja" && yo.rol !== "admin") return Response.json({ error: "Sólo caja o un administrador pueden cobrar" }, { status: 403 });
  return yo;
}

/**
 * Turno abierto con su resumen, cuentas abiertas (completas), cobradas (resumidas) y el último corte.
 * `?cuenta=id`: una cuenta completa, con sus rondas (el detalle de una cobrada).
 */
export async function GET(request: Request) {
  await connection();
  const yo = await exigirCaja();
  if (yo instanceof Response) return yo;
  const id = new URL(request.url).searchParams.get("cuenta");
  if (id != null) {
    const cuenta = /^\d+$/.test(id) ? cuentaPorId(Number(id)) : undefined;
    return cuenta ? Response.json({ cuenta }) : Response.json({ error: "Esa cuenta no existe" }, { status: 404 });
  }
  return Response.json({ estado: estadoCaja(), yo });
}

/** Una acción ({ accion: "pago.registrar", ... }); responde con el estado ya actualizado. */
export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await exigirCaja();
  if (yo instanceof Response) return yo;

  const parsed = AccionCajaSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos", detalle: z.flattenError(parsed.error) }, { status: 400 });
  }
  try {
    const resultado = ejecutarAccionCaja(parsed.data, yo);
    return Response.json({ ...resultado, estado: estadoCaja() });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[caja] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
