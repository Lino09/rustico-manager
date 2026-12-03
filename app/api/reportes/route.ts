import { connection } from "next/server";
import { sesionActual } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/errores";
import { detalleTurno, reporte, resolverPeriodo } from "@/lib/reportes";

/**
 * Reporte de ventas de un periodo: ?periodo=hoy|ayer|7dias|mes|mesPasado o ?desde=…&hasta=…
 * (días del restaurante, AAAA-MM-DD). Con ?turno=<id>: el corte completo de ese turno. Sólo admin.
 */
export async function GET(request: Request) {
  await connection();
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "admin") return Response.json({ error: "Sólo un administrador puede ver los reportes" }, { status: 403 });
  try {
    const params = new URL(request.url).searchParams;
    const turno = params.get("turno");
    if (turno != null) {
      const id = Number(turno);
      if (!Number.isInteger(id) || id <= 0) throw new ErrorDeNegocio("Turno inválido", 400);
      return Response.json({ corte: detalleTurno(id) });
    }
    const { desde, hasta } = resolverPeriodo(params);
    return Response.json({ reporte: reporte(desde, hasta) });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[reportes] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
