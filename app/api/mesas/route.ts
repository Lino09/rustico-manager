import { connection } from "next/server";
import { listarMesas } from "@/lib/comandas";

export async function GET() {
  await connection();
  return Response.json({ mesas: listarMesas() });
}
