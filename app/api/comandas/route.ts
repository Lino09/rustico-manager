import { connection } from "next/server";
import { z } from "zod";
import { ROLES_QUE_TOMAN_PEDIDOS, sesionActual } from "@/lib/auth";
import {
  crearComanda,
  ErrorDeNegocio,
  listarComandasPendientes,
  NuevaComandaSchema,
} from "@/lib/comandas";
import { darPorServidas } from "@/lib/cocina";
import { seqActual } from "@/lib/eventos";
import { rechazarPeticionAjena } from "@/lib/peticion";

export async function GET() {
  await connection();
  if (!(await sesionActual())) {
    return Response.json({ error: "Entra con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  }
  // Lista y seq en el mismo tick (sin await en medio): la lista incluye
  // exactamente los cambios hasta ese seq. Antes se limpian las rondas que ya se dan
  // por servidas, para que cocina no vea las viejas mientras llega el siguiente barrido.
  darPorServidas();
  const comandas = listarComandasPendientes();
  return Response.json({ comandas, seq: seqActual() });
}

export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;

  const empleado = await sesionActual();
  if (!empleado) {
    return Response.json({ error: "Tu sesión venció; vuelve a entrar con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  }
  if (!ROLES_QUE_TOMAN_PEDIDOS.includes(empleado.rol)) {
    return Response.json({ error: "Tu usuario no puede enviar comandas" }, { status: 403 });
  }

  let cuerpo: unknown;
  try {
    cuerpo = await request.json();
  } catch {
    return Response.json({ error: "JSON inválido" }, { status: 400 });
  }

  const parsed = NuevaComandaSchema.safeParse(cuerpo);
  if (!parsed.success) {
    return Response.json(
      { error: "Datos inválidos", detalle: z.flattenError(parsed.error) },
      { status: 400 },
    );
  }

  try {
    const { comanda, duplicada } = crearComanda(parsed.data, empleado.id);
    // 201 la primera vez; 200 si es un reintento del mismo envío. En ambos casos el
    // teléfono puede dar la comanda por recibida.
    return Response.json({ comanda, duplicada }, { status: duplicada ? 200 : 201 });
  } catch (e) {
    if (e instanceof ErrorDeNegocio) {
      return Response.json({ error: e.message, ...e.detalle }, { status: e.status });
    }
    console.error("[comandas] error al crear", e);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
