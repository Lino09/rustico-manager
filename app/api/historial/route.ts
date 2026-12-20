import { connection } from "next/server";
import { sesionActual } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/errores";
import { diaDeNegocio } from "@/lib/fechas";
import { historialDeCuenta, historialDelDia } from "@/lib/historial";

/**
 * Historial: ?fecha=AAAA-MM-DD (día del restaurante; sin nada, hoy) da las cuentas de ese día;
 * ?cuenta=<id>, los tickets de esa cuenta tal como se imprimieron. Sólo admin.
 */
export async function GET(request: Request) {
  await connection();
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "admin") return Response.json({ error: "Sólo un administrador puede ver el historial" }, { status: 403 });
  try {
    const params = new URL(request.url).searchParams;
    const cuenta = params.get("cuenta");
    if (cuenta != null) {
      const id = Number(cuenta);
      if (!Number.isInteger(id) || id <= 0) throw new ErrorDeNegocio("Cuenta inválida", 400);
      return Response.json(historialDeCuenta(id));
    }
    return Response.json(historialDelDia(params.get("fecha") || diaDeNegocio(Date.now())));
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[historial] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
