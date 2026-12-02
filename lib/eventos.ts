import { EventEmitter } from "node:events";
import type { Cambio, Evento, EventoCambio } from "./eventos-tipos";

// Bus en memoria del proceso. Vive en `globalThis` porque la cola de impresión
// (cargada desde instrumentation.ts) y las rutas pueden ser instancias de
// módulo distintas en `next dev`; así ambas publican en el mismo bus.
type Bus = { emisor: EventEmitter; seq: number };
const g = globalThis as unknown as { __busEventos?: Bus };
const bus: Bus = (g.__busEventos ??= (() => {
  const emisor = new EventEmitter();
  emisor.setMaxListeners(0); // un oyente por teléfono conectado
  return { emisor, seq: 0 };
})());

/**
 * Publicar justo después de escribir en la base, sin `await` de por medio: así
 * ninguna lectura puede ver el cambio guardado con un `seq` que aún no lo incluye.
 */
export function publicar(cambio: Cambio) {
  const evento: EventoCambio = { ...cambio, seq: ++bus.seq };
  bus.emisor.emit("evento", evento);
}

/** Último `seq` publicado. Se reinicia a 0 si se reinicia el servidor (el cliente recibe "hola" y recarga). */
export function seqActual(): number {
  return bus.seq;
}

export function suscribir(fn: (e: Evento) => void): () => void {
  bus.emisor.on("evento", fn);
  return () => bus.emisor.off("evento", fn);
}

/** Teléfonos/pantallas conectados al stream ahora mismo. */
export function contarSuscriptores(): number {
  return bus.emisor.listenerCount("evento");
}
