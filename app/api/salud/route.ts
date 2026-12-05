import { connection } from "next/server";
import { db } from "@/lib/db";
import { contarSuscriptores } from "@/lib/eventos";
import { estadoImpresora, estadoImpresoraCaja } from "@/lib/impresion/senal";

// Ping de los teléfonos para saber si el servidor (y la base) responden.
export async function GET() {
  await connection();
  db().prepare("SELECT 1").get();
  return Response.json(
    { ok: true, conexionesEnVivo: contarSuscriptores(), impresora: estadoImpresora(), impresoraCaja: estadoImpresoraCaja() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
