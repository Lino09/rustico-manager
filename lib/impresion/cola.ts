import { db } from "../db";
import { publicar } from "../eventos";
import type { EstadoImpresora, Impresion } from "../eventos-tipos";
import { ErrorPermanente, renderizar } from "./plantillas";
import { type ConfigImpresora, configImpresoras } from "./config";
import { imprimirEnConsola, imprimirEnTermica } from "./salida";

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

/** Lo que sale en la impresora de caja, si hay una aparte. Todo lo demás va a cocina. */
// "nota" es un aviso de /backstage para la impresora de caja; el mismo aviso para cocina es "aviso".
export const TIPOS_CAJA = ["cuenta", "corte", "bebidas", "nota"];

const ahora = () => new Date().toISOString();

type Filtro = { tipos: string[] } | { excepto: string[] };

/**
 * La cola de UNA impresora: sus trabajos salen en orden estricto y, si la impresora falla,
 * esperan sin detener a la otra impresora. `tipos`/`excepto` dicen qué trabajos le tocan.
 */
class ColaImpresion {
  private ocupado = false;
  private detenida = false;
  private otraVuelta = false;
  private timer: NodeJS.Timeout | null = null;
  estado: EstadoImpresora;
  private impresora!: ConfigImpresora;
  private filtroSql!: string;
  private filtroTipos!: string;
  private etiqueta!: string;

  constructor(
    impresora: ConfigImpresora,
    filtro: Filtro,
    private readonly alCambiarEstado: () => void,
    hayDos: boolean,
  ) {
    this.estado = this.configurar(impresora, filtro, hayDos);
  }

  /** También con la cola andando: el ticket que va a la mitad termina en la de antes; el siguiente, en ésta. */
  configurar(impresora: ConfigImpresora, filtro: Filtro, hayDos: boolean): EstadoImpresora {
    // Si es la misma dirección, lo que se sabe de ella (apagada, sin papel) sigue valiendo.
    if (this.impresora?.url !== impresora.url) {
      this.impresora = impresora;
      this.estado = { ok: true, error: null, configurada: impresora.url !== "" };
    }
    this.filtroSql = "tipos" in filtro ? "IN" : "NOT IN";
    this.filtroTipos = JSON.stringify("tipos" in filtro ? filtro.tipos : filtro.excepto);
    this.etiqueta = hayDos ? `[impresión ${impresora.nombre}]` : "[impresión]";
    return this.estado;
  }

  /** Ya no hay esta impresora: no toma más tickets (el que va a la mitad termina). */
  detener() {
    this.detenida = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private marcarImpresora(ok: boolean, error: string | null) {
    if (this.estado.ok === ok && this.estado.error === error) return;
    this.estado = { ok, error, configurada: this.estado.configurada };
    if (ok) console.log(`${this.etiqueta} la impresora volvió`);
    this.alCambiarEstado();
  }

  iniciar() {
    const { url, errorConfig } = this.impresora;
    console.log(`${this.etiqueta} cola iniciada (${url || "sin impresora: salida a consola"})`);
    if (errorConfig) console.error(`${this.etiqueta} ${errorConfig}`);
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
    if (this.detenida) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.ciclo(), ms);
  }

  private async ciclo() {
    this.timer = null;
    this.ocupado = true;
    let espera = SONDEO_MS;
    try {
      for (;;) {
        if (this.detenida) break;
        this.otraVuelta = false;
        // Orden estricto: siempre el pendiente más antiguo de esta impresora, aunque esté en espera.
        const t = db()
          .prepare(
            `SELECT id, comanda_id AS comandaId, tipo, contenido, intentos, posible_duplicado AS posibleDuplicado,
                    siguiente_intento_en AS siguienteIntentoEn
             FROM trabajos_impresion
             WHERE estado = 'pendiente' AND tipo ${this.filtroSql} (SELECT value FROM json_each(?))
             ORDER BY id LIMIT 1`,
          )
          .get(this.filtroTipos) as Trabajo | undefined;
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
      console.error(`${this.etiqueta} error inesperado en la cola`, e);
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
    const impresora = this.impresora; // si Admin la cambia a media impresión, éste sigue con la suya
    conexion
      .prepare(`UPDATE trabajos_impresion SET estado = 'imprimiendo', intentos = intentos + 1 WHERE id = ?`)
      .run(t.id);

    try {
      const bloques = renderizar(t.tipo, t.contenido, t.posibleDuplicado === 1);
      if (impresora.url) await imprimirEnTermica(bloques, impresora);
      else imprimirEnConsola(bloques, `trabajo #${t.id} (${t.tipo}), intento ${t.intentos + 1}`);

      conexion
        .prepare(`UPDATE trabajos_impresion SET estado = 'impreso', impreso_en = ?, ultimo_error = NULL WHERE id = ?`)
        .run(ahora(), t.id);
      this.avisar(t, { estado: "impreso", error: null });
      if (this.impresora === impresora) this.marcarImpresora(true, null);
      return true;
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e);
      if (e instanceof ErrorPermanente) {
        conexion
          .prepare(`UPDATE trabajos_impresion SET estado = 'fallido', ultimo_error = ? WHERE id = ?`)
          .run(mensaje, t.id);
        console.error(`${this.etiqueta} trabajo #${t.id} fallido sin reintento: ${mensaje}`);
        this.avisar(t, { estado: "fallido", error: mensaje });
        return true; // no es culpa de la impresora; seguir con el siguiente
      }
      // Falló en una impresora que ya no es ésta: a la nueva, de inmediato.
      const cambio = this.detenida || this.impresora !== impresora;
      const espera = cambio ? 0 : Math.min(ESPERA_BASE_MS * 2 ** t.intentos, ESPERA_MAX_MS);
      conexion
        .prepare(
          `UPDATE trabajos_impresion SET estado = 'pendiente', ultimo_error = ?, siguiente_intento_en = ? WHERE id = ?`,
        )
        .run(mensaje, new Date(Date.now() + espera).toISOString(), t.id);
      console.warn(`${this.etiqueta} trabajo #${t.id} intento ${t.intentos + 1} falló (${mensaje}); reintento en ${espera / 1000}s`);
      this.avisar(t, { estado: "reintentando", error: mensaje });
      if (cambio) {
        despertarTodas(); // si ésta se detuvo, el ticket ahora le toca a la otra cola
        return true;
      }
      this.marcarImpresora(false, mensaje);
      return false;
    }
  }
}

/** Las impresoras del local: la de cocina y, si se configuró aparte, la de caja. */
class Impresoras {
  private readonly cocina: ColaImpresion;
  private caja: ColaImpresion | null;
  private readonly avisar = () =>
    publicar({ tipo: "impresora", impresora: this.estadoImpresora(), impresoraCaja: this.estadoImpresoraCaja() });

  constructor() {
    const { cocina, caja } = configImpresoras();
    this.cocina = new ColaImpresion(cocina, { excepto: caja ? TIPOS_CAJA : [] }, this.avisar, !!caja);
    this.caja = caja && new ColaImpresion(caja, { tipos: TIPOS_CAJA }, this.avisar, true);
  }

  /** Admin → Impresoras: toma la configuración guardada; lo pendiente sale en seguida por donde toque ahora. */
  reconfigurar() {
    const { cocina, caja } = configImpresoras();
    this.cocina.configurar(cocina, { excepto: caja ? TIPOS_CAJA : [] }, !!caja);
    if (caja && this.caja) this.caja.configurar(caja, { tipos: TIPOS_CAJA }, true);
    else if (caja) this.caja = new ColaImpresion(caja, { tipos: TIPOS_CAJA }, this.avisar, true);
    else {
      this.caja?.detener();
      this.caja = null;
    }
    console.log(`[impresión] impresoras cambiadas en Admin: cocina ${cocina.url || "ninguna"}; caja ${caja?.url ?? "la misma"}`);
    // Sin esperar el reintento (hasta un minuto) de la impresora de antes.
    db().prepare(`UPDATE trabajos_impresion SET siguiente_intento_en = ? WHERE estado = 'pendiente'`).run(ahora());
    this.avisar();
    this.despertar();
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
    this.cocina.iniciar();
    this.caja?.iniciar();
  }

  despertar() {
    this.cocina.despertar();
    this.caja?.despertar();
  }

  /** La de cocina (o la única). */
  estadoImpresora(): EstadoImpresora {
    return this.cocina.estado;
  }

  /** La de caja; null si no hay una aparte. */
  estadoImpresoraCaja(): EstadoImpresora | null {
    return this.caja?.estado ?? null;
  }
}

// Un solo worker por proceso, aunque `next dev` vuelva a evaluar este módulo.
const g = globalThis as unknown as { __colaImpresion?: Impresoras };

const despertarTodas = () => g.__colaImpresion?.despertar();

export function iniciarColaImpresion() {
  if (g.__colaImpresion) return;
  g.__colaImpresion = new Impresoras();
  g.__colaImpresion.iniciar();
}
