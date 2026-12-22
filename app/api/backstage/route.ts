import { connection } from "next/server";
import { z } from "zod";
import { sesionActual, type Empleado } from "@/lib/auth";
import { AvisoSchema, correrConsulta, enviarAviso, estadoBackstage } from "@/lib/backstage";
import { ErrorDeNegocio } from "@/lib/errores";
import { ZONA } from "@/lib/fechas";
import { ticketPorId, ticketsDeComanda } from "@/lib/historial";
import { rechazarPeticionAjena } from "@/lib/peticion";

async function exigirAdmin(): Promise<Empleado | Response> {
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "admin") return Response.json({ error: "Sólo un administrador puede entrar a backstage" }, { status: 403 });
  return yo;
}

const error = (e: unknown, donde: string) => {
  if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
  console.error(`[backstage] error en ${donde}`, e);
  return Response.json({ error: "Error interno" }, { status: 500 });
};

/**
 * Sin nada: tablas, notas recientes y a quién se le pueden mandar.
 * ?comanda=<id>: los tickets de esa comanda tal como se imprimieron. ?ticket=<id>: uno solo.
 */
export async function GET(request: Request) {
  await connection();
  const yo = await exigirAdmin();
  if (yo instanceof Response) return yo;
  try {
    const params = new URL(request.url).searchParams;
    for (const clave of ["comanda", "ticket"] as const) {
      const valor = params.get(clave);
      if (valor == null) continue;
      const id = Number(valor);
      if (!Number.isInteger(id) || id <= 0) throw new ErrorDeNegocio("Número inválido", 400);
      return Response.json({ zona: ZONA, tickets: clave === "comanda" ? ticketsDeComanda(id) : [ticketPorId(id)] });
    }
    return Response.json({ estado: estadoBackstage(), yo });
  } catch (e) {
    return error(e, "GET");
  }
}

const AccionSchema = z.discriminatedUnion("accion", [
  z.object({ accion: z.literal("consulta"), sql: z.string().max(20_000, "La consulta es demasiado larga") }),
  AvisoSchema,
]);

/** { accion: "consulta", sql } → el resultado. { accion: "aviso.enviar", … } → el aviso y el estado. */
export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await exigirAdmin();
  if (yo instanceof Response) return yo;
  const parsed = AccionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
  try {
    const a = parsed.data;
    if (a.accion === "consulta") return Response.json(await correrConsulta(a.sql));
    const aviso = enviarAviso(a, yo);
    return Response.json({ aviso, estado: estadoBackstage() });
  } catch (e) {
    return error(e, parsed.data.accion);
  }
}
