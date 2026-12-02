import { connection } from "next/server";
import { listarMenu } from "@/lib/comandas";

export async function GET() {
  await connection(); // better-sqlite3 es síncrono: sin esto se congelaría en el build
  return Response.json({ productos: listarMenu() });
}
