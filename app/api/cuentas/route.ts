import { connection } from "next/server";
import { z } from "zod";
import { ErrorDeAcceso, sesionActual } from "@/lib/auth";
import { ErrorDeNegocio } from "@/lib/comandas";
import { imprimirCuenta, listarCuentasAbiertas } from "@/lib/cuentas";
import { AutorizaSchema, CamposDescuento, darDescuento } from "@/lib/descuentos";
import { AccionesTraspaso, ejecutarTraspaso } from "@/lib/traspasos";
import { estadoImpresoraCaja } from "@/lib/impresion/senal";
import { rechazarPeticionAjena } from "@/lib/peticion";

const sinSesion = () => Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });

/** Cuentas abiertas con sus rondas: para ver qué mesas están ocupadas y cuánto llevan. */
export async function GET() {
  await connection();
  const yo = await sesionActual();
  if (!yo) return sinSesion();
  return Response.json({ cuentas: listarCuentasAbiertas() });
}

const AccionCuentaSchema = z.discriminatedUnion("accion", [
  z.object({ accion: z.literal("imprimir"), cuentaId: z.number().int().positive() }),
  /** Un mesero necesita el PIN de caja o admin (autoriza); ellos lo dan directo. */
  z.object({ accion: z.literal("descuento.dar"), ...CamposDescuento, autoriza: AutorizaSchema.optional() }),
  /** Pasar platillos a otra cuenta, cambiar de mesa, juntar cuentas. */
  ...AccionesTraspaso,
]);

/** El mesero pide la cuenta impresa, da un descuento con autorización o mueve platillos entre cuentas. */
export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const yo = await sesionActual();
  if (!yo) return sinSesion();
  const parsed = AccionCuentaSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos", detalle: z.flattenError(parsed.error) }, { status: 400 });
  }
  try {
    const a = parsed.data;
    if (a.accion === "imprimir") {
      imprimirCuenta(a.cuentaId);
      // Con impresora de caja aparte, el mesero tiene que ir por ella a caja.
      return Response.json({ ok: true, enCaja: estadoImpresoraCaja() !== null });
    } else if (a.accion === "descuento.dar") darDescuento(a, yo);
    else return Response.json({ ok: true, ...ejecutarTraspaso(a, yo) });
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    // PIN de quien autoriza incorrecto o bloqueado: la sesión de quien pide sigue bien.
    if (e instanceof ErrorDeAcceso) return Response.json({ error: e.message, autorizacion: true }, { status: e.status === 429 ? 429 : 403 });
    console.error("[cuentas] error", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
