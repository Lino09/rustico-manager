import { connection } from "next/server";
import { z } from "zod";
import { sesionActual } from "@/lib/auth";
import { avisosPendientesPara, marcarAvisoLeido } from "@/lib/backstage";
import { rechazarPeticionAjena } from "@/lib/peticion";

// Avisos que manda un admin desde /backstage: cada quien ve los suyos (mesero, caja, cocina o
// admin) hasta dar "Enterado".

const sinSesion = () => Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });

export async function GET() {
  await connection();
  const yo = await sesionActual();
  if (!yo) return sinSesion();
  return Response.json({ avisos: avisosPendientesPara(yo) });
}

const Leido = z.object({ accion: z.literal("leido"), id: z.number().int().positive() });

export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await sesionActual();
  if (!yo) return sinSesion();
  const parsed = Leido.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Datos inválidos" }, { status: 400 });
  try {
    marcarAvisoLeido(parsed.data.id, yo);
    return Response.json({ avisos: avisosPendientesPara(yo) });
  } catch (e) {
    console.error("[avisos] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
