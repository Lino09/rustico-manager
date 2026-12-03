import { connection } from "next/server";
import { z } from "zod";
import { sesionActual, type Empleado } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/errores";
import { AccionInventarioSchema, ejecutarAccionInventario, estadoInventario, movimientosDe } from "@/lib/inventario";
import { rechazarPeticionAjena } from "@/lib/peticion";

async function exigirAdmin(): Promise<Empleado | Response> {
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "admin") return Response.json({ error: "Sólo un administrador puede ver el inventario" }, { status: 403 });
  return yo;
}

/** Insumos, recetas y último conteo. Con ?movimientos=<insumoId>: el historial de ese insumo. */
export async function GET(request: Request) {
  await connection();
  const yo = await exigirAdmin();
  if (yo instanceof Response) return yo;
  const insumo = Number(new URL(request.url).searchParams.get("movimientos"));
  if (Number.isInteger(insumo) && insumo > 0) return Response.json({ movimientos: movimientosDe(insumo) });
  return Response.json({ estado: estadoInventario() });
}

/** Una acción ({ accion: "compra", ... }); responde con el estado ya actualizado. */
export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await exigirAdmin();
  if (yo instanceof Response) return yo;

  const parsed = AccionInventarioSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos", detalle: z.flattenError(parsed.error) }, { status: 400 });
  }
  try {
    ejecutarAccionInventario(parsed.data, yo);
    return Response.json({ estado: estadoInventario() });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[inventario] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
