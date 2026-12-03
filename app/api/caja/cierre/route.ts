import { connection } from "next/server";
import { sesionActual } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/errores";
import { nombreArchivoCierre, pdfCierre } from "@/lib/pdf-cierre";
import { datosCierre } from "@/lib/reportes";

/** PDF del cierre de un turno ya cerrado: ?turno=ID. Caja o admin (quien hace el corte lo baja en su celular). */
export async function GET(request: Request) {
  await connection();
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  if (yo.rol !== "caja" && yo.rol !== "admin") return Response.json({ error: "Sólo caja o un administrador pueden bajar el cierre" }, { status: 403 });
  const id = Number(new URL(request.url).searchParams.get("turno"));
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Falta el turno" }, { status: 400 });
  try {
    const datos = datosCierre(id);
    const pdf = await pdfCierre(datos);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${nombreArchivoCierre(datos)}"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[cierre] error al generar el PDF", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
