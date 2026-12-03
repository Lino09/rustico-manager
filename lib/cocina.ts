// Que el sistema funcione igual si cocina usa la pantalla o sólo los tickets impresos.
//
// Si cocina no marca "Listo", una ronda se queda pendiente para siempre. Aquí se decide cuándo
// darla por servida sin que nadie la marque, para que la pantalla de cocina no se llene de
// comandas viejas y los avisos de cambio de mesa no repitan comida que ya se comió.
//
// Sin "server-only": lo usa también el barrido que arranca instrumentation.ts.
import { db } from "./db";
import { publicar } from "./eventos";
import { diaDeNegocio, inicioDelDia } from "./fechas";

const minutos = Number(process.env.COCINA_MINUTOS_SERVIDA);
/** Pasado este tiempo desde que se mandó, una ronda que cocina no marcó se da por servida. */
export const MINUTOS_SERVIDA = Number.isInteger(minutos) && minutos >= 5 && minutos <= 600 ? minutos : 40;

/** ¿Ya pasó el tiempo para dar por servida una ronda mandada a esta hora? */
export function yaSeSirvio(creadaEn: string, ahora = Date.now()): boolean {
  return ahora - Date.parse(creadaEn) >= MINUTOS_SERVIDA * 60_000;
}

/**
 * Marca como servidas, sin que cocina las toque, las rondas pendientes que:
 *  - son de un día de negocio anterior, o
 *  - su cuenta ya se cobró o se canceló y se mandaron hace más de MINUTOS_SERVIDA, o
 *  - se cancelaron completas hace más de MINUTOS_SERVIDA (cocina nunca dio "enterado").
 * Una cuenta que se paga antes de comer (para llevar) sigue en cocina hasta que pase el tiempo.
 * Devuelve cuántas marcó.
 */
export function darPorServidas(ahora = Date.now()): number {
  const conexion = db();
  const inicioHoy = new Date(inicioDelDia(diaDeNegocio(ahora))).toISOString();
  const limite = new Date(ahora - MINUTOS_SERVIDA * 60_000).toISOString();
  const ids = conexion
    .transaction(() => {
      const filas = conexion
        .prepare(
          `SELECT c.id FROM comandas c LEFT JOIN cuentas cu ON cu.id = c.cuenta_id
           WHERE c.lista_en IS NULL AND (
             c.creada_en < ?
             OR (cu.estado IN ('cerrada', 'cancelada') AND c.creada_en < ?)
             OR (c.estado = 'cancelada' AND (SELECT max(creada_en) FROM cancelaciones x WHERE x.comanda_id = c.id) < ?)
           )`,
        )
        .all(inicioHoy, limite, limite) as { id: number }[];
      if (filas.length) {
        conexion
          .prepare(`UPDATE comandas SET lista_en = ?, lista_auto = 1 WHERE id IN (SELECT value FROM json_each(?))`)
          .run(new Date(ahora).toISOString(), JSON.stringify(filas.map((f) => f.id)));
      }
      return filas.map((f) => f.id);
    })
    .immediate();
  if (ids.length) publicar({ tipo: "cocina.servidas", comandaIds: ids });
  return ids.length;
}

const CADA_MS = 60_000;

/** Revisa cada minuto. Lo arranca instrumentation.ts; llamarlo de nuevo no duplica el timer. */
export function iniciarBarridoCocina() {
  const g = globalThis as { __barridoCocina?: NodeJS.Timeout };
  if (g.__barridoCocina) return;
  const pasar = () => {
    try {
      const n = darPorServidas();
      if (n) console.log(`[cocina] ${n} ronda(s) sin marcar se dieron por servidas`);
    } catch (e) {
      console.error("[cocina] falló el barrido de rondas pendientes", e);
    }
  };
  pasar();
  g.__barridoCocina = setInterval(pasar, CADA_MS);
  g.__barridoCocina.unref?.();
}
