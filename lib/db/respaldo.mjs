// Respaldos de la base. Lo usan el servidor (al hacer el corte) y `npm run respaldo`
// (a mano o cada hora con el timer de systemd). JS plano para que corra sin compilar.
//
// - Copia en caliente con la API de respaldo de SQLite: no hay que detener el servidor.
// - Se escribe a un archivo temporal, se verifica (integrity_check) y se renombra:
//   nunca queda un respaldo a medias con nombre de bueno.
// - Rotación: todo lo de las últimas 48 h; antes de eso, el más reciente de cada día
//   hasta 90 días; lo más viejo se borra.
// - RESPALDO_COPIA: una segunda carpeta (memoria USB, carpeta sincronizada) donde se
//   deja también cada respaldo, con la misma rotación.
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const HORAS_COMPLETO = 48;
const DIAS_DIARIO = 90;
const PATRON = /^comandas-(\d{4}-\d{2}-\d{2})_(\d{4})(\d{2})?(-[a-z]+)?\.db$/;

export function rutaDb() {
  // turbopackIgnore: igual que en lib/db/index.ts, para que el build no rastree data/.
  return process.env.DB_PATH || path.join(/* turbopackIgnore: true */ process.cwd(), "data", "comandas.db");
}

export function carpetasRespaldo() {
  const principal = process.env.RESPALDO_DIR || path.join(path.dirname(rutaDb()), "respaldos");
  const copia = process.env.RESPALDO_COPIA?.trim() || null;
  return { principal, copia };
}

/** "2026-12-02_143005" en la hora del restaurante (los nombres los lee gente). */
function sello(fecha = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: process.env.RESTAURANTE_TZ || "America/Mexico_City",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(fecha)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}_${p.hour}${p.minute}${p.second}`;
}

/** Respaldos de una carpeta, del más nuevo al más viejo. */
export function listarRespaldos(carpeta) {
  if (!fs.existsSync(carpeta)) return [];
  return fs
    .readdirSync(carpeta)
    .map((nombre) => ({ nombre, m: PATRON.exec(nombre) }))
    .filter((x) => x.m)
    .map(({ nombre, m }) => {
      const ruta = path.join(carpeta, nombre);
      const st = fs.statSync(ruta);
      return { nombre, ruta, dia: m[1], motivo: m[4]?.slice(1) ?? null, bytes: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

/** El respaldo sale en modo WAL como el original; se pasa a un solo archivo autocontenido. */
function compactar(ruta) {
  const d = new Database(ruta, { fileMustExist: true });
  try {
    d.pragma("journal_mode = DELETE");
  } finally {
    d.close();
  }
  for (const f of [`${ruta}-wal`, `${ruta}-shm`]) fs.rmSync(f, { force: true });
}

function verificar(ruta) {
  const d = new Database(ruta, { readonly: true, fileMustExist: true });
  try {
    const r = d.pragma("integrity_check", { simple: true });
    if (r !== "ok") throw new Error(`el respaldo no pasó integrity_check: ${r}`);
    // Que sea de verdad la base de comandas y no un archivo vacío.
    d.prepare("SELECT count(*) FROM comandas").get();
  } finally {
    d.close();
  }
}

/** Borra según la política de rotación. Devuelve los nombres borrados. */
export function rotar(carpeta, ahora = Date.now()) {
  const borrados = [];
  const diasVistos = new Set();
  for (const r of listarRespaldos(carpeta)) {
    const edadH = (ahora - r.mtime) / 3_600_000;
    if (edadH <= HORAS_COMPLETO) {
      diasVistos.add(r.dia);
      continue;
    }
    // Más viejo de 48 h: sólo el más reciente de su día (la lista va de nuevo a viejo).
    const conservar = edadH <= DIAS_DIARIO * 24 && !diasVistos.has(r.dia);
    diasVistos.add(r.dia);
    if (!conservar) {
      fs.rmSync(r.ruta, { force: true });
      borrados.push(r.nombre);
    }
  }
  return borrados;
}

/**
 * @typedef {{ hecho: true, ruta: string, bytes: number, borrados: string[], copia: string | null, errorCopia?: string }
 *   | { hecho: false, razon: string }} ResultadoRespaldo
 */

/**
 * Hace un respaldo. `conexion`: una conexión ya abierta (el servidor pasa la suya);
 * si no, se abre una. `motivo`: sufijo del nombre ("corte", "manual"…).
 * `siCambio`: no hace nada si la base no cambió desde el último respaldo.
 * @param {{ conexion?: import("better-sqlite3").Database | null, motivo?: string | null, siCambio?: boolean }} [opciones]
 * @returns {Promise<ResultadoRespaldo>}
 */
export async function respaldar({ conexion = null, motivo = null, siCambio = false } = {}) {
  const origen = rutaDb();
  const { principal, copia } = carpetasRespaldo();
  fs.mkdirSync(principal, { recursive: true });

  if (siCambio) {
    const ultimo = listarRespaldos(principal)[0];
    const modificada = Math.max(...[origen, `${origen}-wal`].filter((f) => fs.existsSync(/* turbopackIgnore: true */ f)).map((f) => fs.statSync(/* turbopackIgnore: true */ f).mtimeMs));
    if (ultimo && ultimo.mtime >= modificada) return { hecho: false, razon: "sin cambios desde el último respaldo" };
  }

  const nombre = `comandas-${sello()}${motivo ? `-${motivo}` : ""}.db`;
  const destino = path.join(principal, nombre);
  const temporal = `${destino}.tmp`;
  const propia = !conexion;
  const db = conexion ?? new Database(origen, { fileMustExist: true });
  try {
    await db.backup(temporal);
  } finally {
    if (propia) db.close();
  }
  try {
    compactar(temporal);
    verificar(temporal);
  } catch (e) {
    for (const f of [temporal, `${temporal}-wal`, `${temporal}-shm`]) fs.rmSync(f, { force: true });
    throw e;
  }
  fs.renameSync(temporal, destino);

  /** @type {ResultadoRespaldo & { hecho: true }} */
  const resultado = { hecho: true, ruta: destino, bytes: fs.statSync(destino).size, borrados: rotar(principal), copia: null };
  if (copia) {
    // La copia puede no estar (USB desconectada): se avisa, pero el respaldo principal ya quedó.
    try {
      if (!fs.existsSync(/* turbopackIgnore: true */ copia)) throw new Error(`no existe la carpeta ${copia} (¿está conectada la memoria?)`);
      fs.copyFileSync(destino, path.join(copia, nombre));
      rotar(copia);
      resultado.copia = path.join(copia, nombre);
    } catch (e) {
      resultado.errorCopia = e instanceof Error ? e.message : String(e);
    }
  }
  return resultado;
}

/** Verifica un respaldo sin tocar nada (para `restaurar`). */
export function verificarRespaldo(ruta) {
  verificar(ruta);
}
