import { connection } from "next/server";
import { sesionActual } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/errores";
import { pdfPeriodo } from "@/lib/pdf-periodo";
import { datosPeriodo, nombreArchivoPeriodo, resolverPeriodo } from "@/lib/reportes";

/** Reporte de ventas de un periodo en PDF: ?periodo=hoy|ayer|… o ?desde=…&hasta=… Sólo admin. */
export async function GET(request: Request) {
  await connection();
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "admin") return Response.json({ error: "Sólo un administrador puede descargar reportes" }, { status: 403 });
  try {
    const { desde, hasta } = resolverPeriodo(new URL(request.url).searchParams);
    const pdf = await pdfPeriodo(datosPeriodo(desde, hasta));
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${nombreArchivoPeriodo(desde, hasta)}"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[reportes] error al generar el PDF", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
