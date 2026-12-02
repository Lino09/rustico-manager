import { connection } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { cerrarSesion, COOKIE_SESION, ErrorDeAcceso, iniciarSesion, sesionActual } from "@/lib/auth";
import { esHttps, rechazarPeticionAjena } from "@/lib/peticion";

/** ¿Quién soy? 401 si no hay sesión válida. */
export async function GET() {
  await connection();
  const empleado = await sesionActual();
  if (!empleado) return Response.json({ error: "Sin sesión" }, { status: 401 });
  return Response.json({ empleado });
}

const Entrada = z.object({ empleadoId: z.number().int().positive(), pin: z.string().max(12) });

export async function POST(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;

  const parsed = Entrada.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Datos inválidos" }, { status: 400 });

  try {
    const { token, empleado, expira } = iniciarSesion(parsed.data.empleadoId, parsed.data.pin);
    (await cookies()).set(COOKIE_SESION, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: esHttps(request),
      path: "/",
      expires: expira,
    });
    return Response.json({ empleado });
  } catch (e) {
    if (e instanceof ErrorDeAcceso) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export async function DELETE(request: Request) {
  const ajena = rechazarPeticionAjena(request);
  if (ajena) return ajena;
  const almacen = await cookies();
  const token = almacen.get(COOKIE_SESION)?.value;
  if (token) cerrarSesion(token);
  almacen.delete(COOKIE_SESION);
  return Response.json({ ok: true });
}
