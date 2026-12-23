import { z } from "zod";
import { urlDeImpresora } from "@/lib/admin";
import { sesionActual } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/comandas";
import { configImpresora } from "@/lib/impresion/config";
import { probarImpresora } from "@/lib/impresion/salida";
import { rechazarPeticionAjena } from "@/lib/peticion";

const Entrada = z.object({ cual: z.enum(["cocina", "caja"]), direccion: z.string().trim().min(1, "Falta la IP").max(100) });

/**
 * Admin → Impresoras → "Imprimir prueba": un ticket de prueba directo a esa dirección, sin pasar por
 * la cola y sin guardar nada, para saber si es la IP correcta antes de cambiarla.
 */
export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "admin") return Response.json({ error: "Sólo un administrador puede entrar aquí" }, { status: 403 });

  const parsed = Entrada.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
  const { cual, direccion } = parsed.data;
  try {
    await probarImpresora(configImpresora(cual, urlDeImpresora(direccion, cual)));
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: `No imprimió: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }
}
