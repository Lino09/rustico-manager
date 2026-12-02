import { connection } from "next/server";
import { sesionActual } from "@/lib/auth";
import { listarCuentasAbiertas } from "@/lib/cuentas";

/** Cuentas abiertas con sus rondas: para ver qué mesas están ocupadas y cuánto llevan. */
export async function GET() {
  await connection();
  const yo = await sesionActual();
  if (!yo) return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  return Response.json({ cuentas: listarCuentasAbiertas() });
}
