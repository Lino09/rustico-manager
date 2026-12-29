import { connection } from "next/server";
import { z } from "zod";
import { sesionActual, type Empleado } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/errores";
import { calcularAjustes } from "@/lib/ajustes-receta";
import { AccionInventarioSchema, ejecutarAccionInventario, estadoConteoCocina, estadoInventario, movimientosDe } from "@/lib/inventario";
import { rechazarPeticionAjena } from "@/lib/peticion";

/** Admin ve y hace todo. Cocina sólo el conteo (dice cuánto queda, para las compras) y corregir la unidad, sin costos ni recetas. */
async function exigirAcceso(): Promise<{ yo: Empleado; soloConteo: boolean } | Response> {
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol === "admin") return { yo, soloConteo: false };
  if (yo.rol === "cocina") return { yo, soloConteo: true };
  return Response.json({ error: "Sólo un administrador puede ver el inventario" }, { status: 403 });
}

/** Insumos, recetas y último conteo. Con ?movimientos=<insumoId>: el historial de ese insumo. Con ?ajustes=1: recetas contra conteos. */
export async function GET(request: Request) {
  await connection();
  const r = await exigirAcceso();
  if (r instanceof Response) return r;
  if (r.soloConteo) return Response.json({ estado: estadoConteoCocina() });
  const params = new URL(request.url).searchParams;
  if (params.get("ajustes")) return Response.json(calcularAjustes());
  const insumo = Number(params.get("movimientos"));
  if (Number.isInteger(insumo) && insumo > 0) return Response.json({ movimientos: movimientosDe(insumo) });
  return Response.json({ estado: estadoInventario() });
}

/** Una acción ({ accion: "compra", ... }); responde con el estado ya actualizado. */
export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const r = await exigirAcceso();
  if (r instanceof Response) return r;
  const { yo, soloConteo } = r;

  const parsed = AccionInventarioSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos", detalle: z.flattenError(parsed.error) }, { status: 400 });
  }
  if (soloConteo && parsed.data.accion !== "conteo" && parsed.data.accion !== "insumo.unidad") {
    return Response.json({ error: "Cocina sólo puede capturar el conteo y corregir la unidad" }, { status: 403 });
  }
  try {
    ejecutarAccionInventario(parsed.data, yo);
    return Response.json({ estado: soloConteo ? estadoConteoCocina() : estadoInventario() });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[inventario] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
