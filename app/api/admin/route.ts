import { connection } from "next/server";
import { z } from "zod";
import { sesionActual, type Empleado } from "@/lib/auth";
import { AccionSchema, ejecutarAccion, estadoAdmin } from "@/lib/admin";
import { ErrorDeNegocio } from "@/lib/comandas";
import { rechazarPeticionAjena } from "@/lib/peticion";

async function exigirAdmin(): Promise<Empleado | Response> {
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "admin") return Response.json({ error: "Sólo un administrador puede entrar aquí" }, { status: 403 });
  return yo;
}

/** Todo lo administrable, incluso lo desactivado. Sólo admin (incluye la lista de empleados). */
export async function GET() {
  await connection();
  const yo = await exigirAdmin();
  if (yo instanceof Response) return yo;
  return Response.json({ estado: estadoAdmin(), yo });
}

/** Una acción ({ accion: "producto.guardar", ... }); responde con el estado ya actualizado. */
export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await exigirAdmin();
  if (yo instanceof Response) return yo;

  const parsed = AccionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const primero = parsed.error.issues[0];
    return Response.json(
      // Los mensajes propios del esquema ("Falta el nombre", "El PIN debe tener…") van directo a la pantalla.
      { error: primero?.message ?? "Datos inválidos", detalle: z.flattenError(parsed.error) },
      { status: 400 },
    );
  }
  try {
    ejecutarAccion(parsed.data, yo);
    return Response.json({ estado: estadoAdmin() });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[admin] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
