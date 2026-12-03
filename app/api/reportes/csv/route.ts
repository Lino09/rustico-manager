import { connection } from "next/server";
import { sesionActual } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/errores";
import { hojaCsv, nombreArchivoCsv, resolverPeriodo } from "@/lib/reportes";
import { TIPOS_CSV, type TipoCsv } from "@/lib/reportes-tipos";

/** Descarga para Excel: ?tipo=pagos|cuentas|…&periodo=… o &desde=…&hasta=… Sólo admin. */
export async function GET(request: Request) {
  await connection();
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "admin") return Response.json({ error: "Sólo un administrador puede descargar reportes" }, { status: 403 });
  try {
    const params = new URL(request.url).searchParams;
    const tipo = params.get("tipo") as TipoCsv;
    if (!TIPOS_CSV.includes(tipo)) throw new ErrorDeNegocio("Tipo de reporte desconocido", 400);
    const { desde, hasta } = resolverPeriodo(params);
    return new Response(hojaCsv(tipo, desde, hasta), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${nombreArchivoCsv(tipo, desde, hasta)}"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[reportes] error en CSV", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
