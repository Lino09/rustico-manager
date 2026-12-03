import { db } from "../db";
import { publicar } from "../eventos";
import type { EstadoImpresora, Impresion } from "../eventos-tipos";
import { ErrorPermanente, renderizar } from "./plantillas";
import { errorConfigImpresora, hayImpresora, imprimirEnConsola, imprimirEnTermica } from "./salida";

type Trabajo = {
  id: number;
  comandaId: number | null;
  tipo: string;
  contenido: string;
  intentos: number;
  posibleDuplicado: number;
  siguienteIntentoEn: string;
};

const SONDEO_MS = 5_000; // red de seguridad por si alguna señal se pierde
const ESPERA_BASE_MS = 5_000;
const ESPERA_MAX_MS = 60_000;

const ahora = () => new Date().toISOString();

class ColaImpresion {
  private ocupado = false;
  private otraVuelta = false;
  private timer: NodeJS.Timeout | null = null;
  private impresora: EstadoImpresora = { ok: true, error: null, configurada: hayImpresora };

  estadoImpresora(): EstadoImpresora {
    return this.impresora;
  }

  private marcarImpresora(ok: boolean, error: string | null) {
    if (this.impresora.ok === ok && this.impresora.error === error) return;
    this.impresora = { ok, error, configurada: hayImpresora };
    if (ok) console.log("[impresión] la impresora volvió");
    publicar({ tipo: "impresora", impresora: this.impresora });
  }

  iniciar() {
    // Lo que quedó a medias cuando se cayó el proceso pudo haber salido o no:
    // se reimprime marcado como posible duplicado. Mejor duplicado que perdido.
    const { changes } = db()
      .prepare(
        `UPDATE trabajos_impresion
         SET estado = 'pendiente', posible_duplicado = 1, siguiente_intento_en = ?
         WHERE estado = 'imprimiendo'`,
      )
      .run(ahora());
    if (changes) console.warn(`[impresión] ${changes} trabajo(s) interrumpido(s); se reimprimen como posible duplicado`);
    console.log(`[impresión] cola iniciada (${hayImpresora ? process.env.PRINTER_URL : "sin impresora: salida a consola"})`);
    if (errorConfigImpresora) console.error(`[impresión] ${errorConfigImpresora}`);
    this.despertar();
  }

  despertar() {
    if (this.ocupado) {
      this.otraVuelta = true;
      return;
    }
    this.programar(0);
  }

  private programar(ms: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.ciclo(), ms);
  }

  private async ciclo() {
    this.timer = null;
    this.ocupado = true;
    let espera = SONDEO_MS;
    try {
      for (;;) {
        this.otraVuelta = false;
        // Orden estricto: siempre el pendiente más antiguo, aunque esté en espera.
        const t = db()
          .prepare(
            `SELECT id, comanda_id AS comandaId, tipo, contenido, intentos, posible_duplicado AS posibleDuplicado,
                    siguiente_intento_en AS siguienteIntentoEn
             FROM trabajos_impresion WHERE estado = 'pendiente' ORDER BY id LIMIT 1`,
          )
          .get() as Trabajo | undefined;
        if (!t) break;

        const faltaMs = Date.parse(t.siguienteIntentoEn) - Date.now();
        if (faltaMs > 0) {
          espera = Math.min(faltaMs, SONDEO_MS);
          break;
        }
        const exito = await this.procesar(t);
        if (!exito) break; // la impresora falló: no insistir con los siguientes ahora
      }
    } catch (e) {
      console.error("[impresión] error inesperado en la cola", e);
    } finally {
      this.ocupado = false;
      this.programar(this.otraVuelta ? 0 : espera);
    }
  }

  private avisar(t: Trabajo, impresion: Impresion) {
    publicar({ tipo: "impresion", trabajoId: t.id, comandaId: t.comandaId, impresion });
  }

  /** Devuelve false si hay que dejar de procesar por ahora (impresora con problema). */
  private async procesar(t: Trabajo): Promise<boolean> {
    const conexion = db();
    conexion
      .prepare(`UPDATE trabajos_impresion SET estado = 'imprimiendo', intentos = intentos + 1 WHERE id = ?`)
      .run(t.id);

    try {
      const bloques = renderizar(t.tipo, t.contenido, t.posibleDuplicado === 1);
      if (hayImpresora) await imprimirEnTermica(bloques);
      else imprimirEnConsola(bloques, `trabajo #${t.id} (${t.tipo}), intento ${t.intentos + 1}`);

      conexion
        .prepare(`UPDATE trabajos_impresion SET estado = 'impreso', impreso_en = ?, ultimo_error = NULL WHERE id = ?`)
        .run(ahora(), t.id);
      this.avisar(t, { estado: "impreso", error: null });
      this.marcarImpresora(true, null);
      return true;
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e);
      if (e instanceof ErrorPermanente) {
        conexion
          .prepare(`UPDATE trabajos_impresion SET estado = 'fallido', ultimo_error = ? WHERE id = ?`)
          .run(mensaje, t.id);
        console.error(`[impresión] trabajo #${t.id} fallido sin reintento: ${mensaje}`);
        this.avisar(t, { estado: "fallido", error: mensaje });
        return true; // no es culpa de la impresora; seguir con el siguiente
      }
      const espera = Math.min(ESPERA_BASE_MS * 2 ** t.intentos, ESPERA_MAX_MS);
      conexion
        .prepare(
          `UPDATE trabajos_impresion SET estado = 'pendiente', ultimo_error = ?, siguiente_intento_en = ? WHERE id = ?`,
        )
        .run(mensaje, new Date(Date.now() + espera).toISOString(), t.id);
      console.warn(`[impresión] trabajo #${t.id} intento ${t.intentos + 1} falló (${mensaje}); reintento en ${espera / 1000}s`);
      this.avisar(t, { estado: "reintentando", error: mensaje });
      this.marcarImpresora(false, mensaje);
      return false;
    }
  }
}

// Un solo worker por proceso, aunque `next dev` vuelva a evaluar este módulo.
const g = globalThis as unknown as { __colaImpresion?: ColaImpresion };

export function iniciarColaImpresion() {
  if (g.__colaImpresion) return;
  g.__colaImpresion = new ColaImpresion();
  g.__colaImpresion.iniciar();
}
