import { connection } from "next/server";
import { z } from "zod";
import { sesionActual } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/comandas";
import { imprimirCuenta, listarCuentasAbiertas } from "@/lib/cuentas";
import { rechazarPeticionAjena } from "@/lib/peticion";

const sinSesion = () => Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });

/** Cuentas abiertas con sus rondas: para ver qué mesas están ocupadas y cuánto llevan. */
export async function GET() {
  await connection();
  const yo = await sesionActual();
  if (!yo) return sinSesion();
  return Response.json({ cuentas: listarCuentasAbiertas() });
}

const ImprimirSchema = z.object({ accion: z.literal("imprimir"), cuentaId: z.number().int().positive() });

/** El mesero pide la cuenta impresa para llevarla a la mesa. */
export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await sesionActual();
  if (!yo) return sinSesion();
  const parsed = ImprimirSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Datos inválidos" }, { status: 400 });
  try {
    imprimirCuenta(parsed.data.cuentaId);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    console.error("[cuentas] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
