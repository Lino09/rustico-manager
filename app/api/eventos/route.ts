import { cookies } from "next/headers";
import { connection } from "next/server";
import { COOKIE_SESION, empleadoDeToken } from "@/lib/auth";
import { suscribir } from "@/lib/eventos";
import type { Evento } from "@/lib/eventos-tipos";
import { estadoImpresora, estadoImpresoraCaja } from "@/lib/impresion/senal";
import { VERSION_SERVIDOR } from "@/lib/version";

const LATIDO_MS = 15_000;
// Cada cuánto se revisa que la sesión siga vigente: al salir, cambiar el PIN o darlo de baja,
// su stream se corta y deja de recibir comandas.
const REVISAR_SESION_MS = 5_000;

// Server-Sent Events: un stream por teléfono. Al conectar se manda "hola" y el
// cliente recarga su estado completo; después sólo llegan los cambios.
// Sólo con sesión: por aquí pasan todas las comandas, y la WiFi puede ser la de los clientes.
export async function GET(request: Request) {
  await connection();
  const token = (await cookies()).get(COOKIE_SESION)?.value;
  if (!token || !empleadoDeToken(token)) {
    return Response.json({ error: "Entra con tu PIN", codigo: "sin-sesion" }, { status: 401 });
  }
  const codificador = new TextEncoder();
  let limpiar = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let cerrado = false;
      const escribir = (texto: string) => {
        if (cerrado) return;
        try {
          controller.enqueue(codificador.encode(texto));
        } catch {
          limpiar();
        }
      };
      const enviar = (e: Evento) => escribir(`data: ${JSON.stringify(e)}\n\n`);

      escribir("retry: 3000\n\n"); // el navegador reintenta a los 3 s si se corta
      enviar({ tipo: "hola", impresora: estadoImpresora(), impresoraCaja: estadoImpresoraCaja(), version: VERSION_SERVIDOR });
      const quitar = suscribir(enviar);
      // Comentario SSE: mantiene viva la conexión y detecta teléfonos que ya no están.
      const latido = setInterval(() => escribir(": latido\n\n"), LATIDO_MS);
      const revisar = setInterval(() => {
        if (!empleadoDeToken(token)) limpiar();
      }, REVISAR_SESION_MS);

      limpiar = () => {
        if (cerrado) return;
        cerrado = true;
        quitar();
        clearInterval(latido);
        clearInterval(revisar);
        try {
          controller.close();
        } catch {}
      };
      request.signal.addEventListener("abort", limpiar);
    },
    cancel() {
      limpiar();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform: evita que la compresión de `next start` retenga el stream
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
