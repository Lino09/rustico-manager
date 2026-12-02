import { connection } from "next/server";
import { suscribir } from "@/lib/eventos";
import type { Evento } from "@/lib/eventos-tipos";
import { estadoImpresora } from "@/lib/impresion/senal";

const LATIDO_MS = 15_000;

// Server-Sent Events: un stream por teléfono. Al conectar se manda "hola" y el
// cliente recarga su estado completo; después sólo llegan los cambios.
export async function GET(request: Request) {
  await connection();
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
      enviar({ tipo: "hola", impresora: estadoImpresora() });
      const quitar = suscribir(enviar);
      // Comentario SSE: mantiene viva la conexión y detecta teléfonos que ya no están.
      const latido = setInterval(() => escribir(": latido\n\n"), LATIDO_MS);

      limpiar = () => {
        if (cerrado) return;
        cerrado = true;
        quitar();
        clearInterval(latido);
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
