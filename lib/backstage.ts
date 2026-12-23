import "server-only";
// /backstage: consultas de sólo lectura a la base y avisos a pantallas e impresoras. Sólo admin (lo revisa la ruta).

import { execFile } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import type { Empleado } from "./auth";
import { db } from "./db";
import { ErrorDeNegocio } from "./errores";
import { publicar } from "./eventos";
import { ZONA } from "./fechas";
import { despertarColaImpresion } from "./impresion/senal";
import { configImpresoras } from "./impresion/config";
import {
  MAX_AVISO,
  type Aviso,
  type AvisoPantalla,
  type DestinoAviso,
  type EstadoBackstage,
  type ImpresoraAviso,
  type PersonaAviso,
  type ResultadoConsulta,
  type TablaEsquema,
} from "./backstage-tipos";

export const LIMITE_FILAS = 2000;
const TIEMPO_MS = 15_000;
const MAX_A_LA_VEZ = 2;

// ---------- Consultas ----------

let corriendo = 0;

/**
 * Corre la consulta en otro proceso (scripts/consulta.mjs), con la base en sólo lectura. Si tarda
 * más de 15 s se mata: una consulta mal hecha no puede dejar sin servicio a los meseros.
 */
export async function correrConsulta(sql: string): Promise<ResultadoConsulta> {
  if (corriendo >= MAX_A_LA_VEZ) throw new ErrorDeNegocio("Ya hay consultas corriendo; espera a que terminen", 429);
  corriendo++;
  try {
    return await new Promise<ResultadoConsulta>((resolve, reject) => {
      const script = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "consulta.mjs");
      const hijo = execFile(
        process.execPath,
        [script],
        { cwd: process.cwd(), env: process.env, timeout: TIEMPO_MS, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024, encoding: "utf8" },
        (err, stdout) => {
          if (err && err.killed) return reject(new ErrorDeNegocio(`La consulta tardó más de ${TIEMPO_MS / 1000} s y se detuvo. Prueba con un WHERE o un LIMIT.`, 408));
          let j: (ResultadoConsulta & { error?: undefined }) | { error: string };
          try {
            j = JSON.parse(stdout);
          } catch {
            console.error("[backstage] la consulta no respondió JSON", err);
            return reject(new ErrorDeNegocio(stdout.length >= 64 * 1024 * 1024 ? "El resultado es demasiado grande" : "No se pudo correr la consulta", 500));
          }
          if (j.error !== undefined) return reject(new ErrorDeNegocio(j.error, 400));
          resolve(j);
        },
      );
      hijo.stdin?.end(JSON.stringify({ sql, limite: LIMITE_FILAS }));
    });
  } finally {
    corriendo--;
  }
}

function tablas(): TablaEsquema[] {
  const c = db();
  const nombres = c.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).pluck().all() as string[];
  return nombres.map((nombre) => {
    const q = `"${nombre.replaceAll('"', '""')}"`;
    return {
      nombre,
      columnas: (c.prepare(`PRAGMA table_info(${q})`).all() as { name: string }[]).map((x) => x.name),
      filas: c.prepare(`SELECT count(*) FROM ${q}`).pluck().get() as number,
    };
  });
}

// ---------- Avisos a pantallas e impresoras ----------

const ROLES_AVISO: { rol: string; todos: string }[] = [
  { rol: "mesero", todos: "todos los meseros" },
  { rol: "caja", todos: "caja" },
  { rol: "cocina", todos: "cocina" },
  { rol: "admin", todos: "los administradores" },
];

const personas = () =>
  db()
    .prepare(
      `SELECT id, nombre, rol FROM empleados WHERE activo = 1
       ORDER BY CASE rol WHEN 'mesero' THEN 0 WHEN 'caja' THEN 1 WHEN 'cocina' THEN 2 ELSE 3 END, nombre`,
    )
    .all() as PersonaAviso[];

/** "todos los meseros, Caja Prueba": un grupo completo (de más de uno) se nombra como grupo; si no, por nombre. */
export function textoDestinos(elegidos: PersonaAviso[], activos: PersonaAviso[]): string {
  const partes: string[] = [];
  for (const { rol, todos } of ROLES_AVISO) {
    const del = elegidos.filter((p) => p.rol === rol);
    if (!del.length) continue;
    const total = activos.filter((p) => p.rol === rol).length;
    if (del.length === total && total > 1) partes.push(todos);
    else partes.push(...del.map((p) => p.nombre));
  }
  return partes.join(", ");
}

export const AvisoSchema = z.object({
  accion: z.literal("aviso.enviar"),
  texto: z.string().trim().min(1, "Escribe el aviso").max(MAX_AVISO, `El aviso es de máximo ${MAX_AVISO} letras`),
  /** A quiénes les sale en pantalla. */
  empleadoIds: z.array(z.number().int().positive()).max(200),
  /** En qué impresoras sale. Sin impresora de caja aparte, todo sale en la única. */
  impresoras: z.array(z.enum(["cocina", "caja"])).max(2),
});

type FilaAviso = { id: number; texto: string; de: string; paraTexto: string; impresoras: string; creadoEn: string };
const SELECT_AVISOS = `SELECT a.id, a.texto, d.nombre AS de, a.para_texto AS paraTexto, a.impresoras, a.creado_en AS creadoEn
  FROM avisos a JOIN empleados d ON d.id = a.de_empleado_id`;

function conDestinos(filas: FilaAviso[]): Aviso[] {
  if (!filas.length) return [];
  const destinos = db()
    .prepare(
      `SELECT ad.aviso_id AS avisoId, ad.empleado_id AS empleadoId, e.nombre, e.rol, ad.leido_en AS leidoEn
       FROM aviso_destinos ad JOIN empleados e ON e.id = ad.empleado_id
       WHERE ad.aviso_id IN (SELECT value FROM json_each(?))
       ORDER BY e.nombre`,
    )
    .all(JSON.stringify(filas.map((f) => f.id))) as (DestinoAviso & { avisoId: number })[];
  return filas.map((f) => ({
    id: f.id,
    texto: f.texto,
    de: f.de,
    paraTexto: f.paraTexto,
    impresoras: JSON.parse(f.impresoras) as ImpresoraAviso[],
    creadoEn: f.creadoEn,
    destinos: destinos.filter((d) => d.avisoId === f.id).map(({ empleadoId, nombre, rol, leidoEn }) => ({ empleadoId, nombre, rol, leidoEn })),
  }));
}

export function enviarAviso(a: z.infer<typeof AvisoSchema>, yo: Empleado): Aviso {
  const activos = personas();
  const ids = [...new Set(a.empleadoIds)];
  const elegidos = ids.map((id) => activos.find((p) => p.id === id));
  if (elegidos.some((p) => !p)) throw new ErrorDeNegocio("Alguien de la lista ya no está activo; vuelve a cargar la página");
  const { cocina, caja } = configImpresoras();
  const configurada = !!cocina.url;
  // Sin impresora de caja aparte, "cocina" y "caja" son la misma: sale una vez.
  let impresoras = [...new Set(a.impresoras)];
  if (!caja && impresoras.length) impresoras = ["cocina"];
  if (!configurada) impresoras = [];
  if (!ids.length && !impresoras.length) {
    throw new ErrorDeNegocio(configurada ? "Elige a quién le sale o en qué impresora" : "Elige a quién le sale (no hay impresora configurada)", 400);
  }
  const paraTexto = textoDestinos(elegidos as PersonaAviso[], activos);
  const c = db();
  const id = c.transaction(() => {
    const id = Number(
      c
        .prepare(`INSERT INTO avisos (texto, de_empleado_id, para_texto, impresoras) VALUES (?, ?, ?, ?)`)
        .run(a.texto, yo.id, paraTexto, JSON.stringify(impresoras)).lastInsertRowid,
    );
    const destino = c.prepare(`INSERT INTO aviso_destinos (aviso_id, empleado_id) VALUES (?, ?)`);
    for (const e of ids) destino.run(id, e);
    const creadoEn = c.prepare(`SELECT creado_en FROM avisos WHERE id = ?`).pluck().get(id) as string;
    const contenido = JSON.stringify({ avisoId: id, titulo: "AVISO", texto: a.texto, de: yo.nombre, para: paraTexto || null, creadaEn: creadoEn });
    // Qué impresora lo saca lo decide el tipo (lib/impresion/cola.ts): 'nota' va a caja; 'aviso', a cocina.
    const trabajo = c.prepare(`INSERT INTO trabajos_impresion (tipo, comanda_id, contenido) VALUES (?, NULL, ?)`);
    for (const imp of impresoras) trabajo.run(imp === "caja" ? "nota" : "aviso", contenido);
    return id;
  })();
  if (impresoras.length) despertarColaImpresion();
  publicar({ tipo: "avisos" });
  return conDestinos([c.prepare(`${SELECT_AVISOS} WHERE a.id = ?`).get(id) as FilaAviso])[0];
}

/** Los avisos de quien tiene la sesión que todavía no da por enterados. */
export function avisosPendientesPara(yo: Empleado): AvisoPantalla[] {
  return db()
    .prepare(
      `SELECT a.id, a.texto, d.nombre AS de, a.creado_en AS creadoEn
       FROM aviso_destinos ad JOIN avisos a ON a.id = ad.aviso_id JOIN empleados d ON d.id = a.de_empleado_id
       WHERE ad.empleado_id = ? AND ad.leido_en IS NULL
       ORDER BY a.id`,
    )
    .all(yo.id) as AvisoPantalla[];
}

export function marcarAvisoLeido(id: number, yo: Empleado) {
  const r = db()
    .prepare(`UPDATE aviso_destinos SET leido_en = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE aviso_id = ? AND empleado_id = ? AND leido_en IS NULL`)
    .run(id, yo.id);
  if (r.changes) publicar({ tipo: "avisos" });
}

// ---------- Todo lo de la pantalla ----------

export function estadoBackstage(): EstadoBackstage {
  const { cocina, caja } = configImpresoras();
  return {
    zona: ZONA,
    tablas: tablas(),
    avisos: conDestinos(db().prepare(`${SELECT_AVISOS} ORDER BY a.id DESC LIMIT 30`).all() as FilaAviso[]),
    personas: personas(),
    impresoras: { configurada: !!cocina.url, cajaAparte: !!caja },
    limiteFilas: LIMITE_FILAS,
  };
}
