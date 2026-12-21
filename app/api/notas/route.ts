import { connection } from "next/server";
import { z } from "zod";
import { sesionActual, type Empleado } from "@/lib/auth";
import { marcarNotaLeida, notasPendientesPara } from "@/lib/backstage";
import { rechazarPeticionAjena } from "@/lib/peticion";

// Notas a caja (las manda un admin desde /backstage): las ve quien está en Caja hasta dar "Enterado".

async function exigirCaja(): Promise<Empleado | Response> {
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "caja" && yo.rol !== "admin") return Response.json({ error: "Las notas son para caja" }, { status: 403 });
  return yo;
}

export async function GET() {
  await connection();
  const yo = await exigirCaja();
  if (yo instanceof Response) return yo;
  return Response.json({ notas: notasPendientesPara(yo) });
}

const Leida = z.object({ accion: z.literal("leida"), id: z.number().int().positive() });

export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await exigirCaja();
  if (yo instanceof Response) return yo;
  const parsed = Leida.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Datos inválidos" }, { status: 400 });
  try {
    marcarNotaLeida(parsed.data.id, yo);
    return Response.json({ notas: notasPendientesPara(yo) });
  } catch (e) {
    console.error("[notas] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
