import "server-only";
// /backstage: consultas de sólo lectura a la base y notas para caja. Sólo admin (lo revisa la ruta).

import { execFile } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import type { Empleado } from "./auth";
import { db } from "./db";
import { ErrorDeNegocio } from "./errores";
import { publicar } from "./eventos";
import { ZONA } from "./fechas";
import { despertarColaImpresion } from "./impresion/senal";
import { MAX_NOTA, type EstadoBackstage, type NotaCaja, type ResultadoConsulta, type TablaEsquema } from "./backstage-tipos";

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

// ---------- Notas a caja ----------

type FilaNota = {
  id: number;
  texto: string;
  de: string;
  paraId: number | null;
  paraNombre: string | null;
  imprimir: number;
  creadaEn: string;
  leidaEn: string | null;
  leidaPor: string | null;
};

const SELECT_NOTAS = `
  SELECT n.id, n.texto, d.nombre AS de, n.para_empleado_id AS paraId, p.nombre AS paraNombre, n.imprimir,
         n.creada_en AS creadaEn, n.leida_en AS leidaEn, l.nombre AS leidaPor
  FROM notas_caja n
  JOIN empleados d ON d.id = n.de_empleado_id
  LEFT JOIN empleados p ON p.id = n.para_empleado_id
  LEFT JOIN empleados l ON l.id = n.leida_por`;

const nota = (f: FilaNota): NotaCaja => ({
  id: f.id,
  texto: f.texto,
  de: f.de,
  para: f.paraId ? { id: f.paraId, nombre: f.paraNombre ?? `#${f.paraId}` } : null,
  imprimir: f.imprimir === 1,
  creadaEn: f.creadaEn,
  leidaEn: f.leidaEn,
  leidaPor: f.leidaPor,
});

/** Las notas que le tocan a quien está en caja y nadie ha dado por enteradas. */
export function notasPendientesPara(yo: Empleado): NotaCaja[] {
  return (
    db()
      .prepare(`${SELECT_NOTAS} WHERE n.leida_en IS NULL AND (n.para_empleado_id IS NULL OR n.para_empleado_id = ?) ORDER BY n.id`)
      .all(yo.id) as FilaNota[]
  ).map(nota);
}

export function marcarNotaLeida(id: number, yo: Empleado) {
  const r = db()
    .prepare(
      `UPDATE notas_caja SET leida_en = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), leida_por = ?
       WHERE id = ? AND leida_en IS NULL AND (para_empleado_id IS NULL OR para_empleado_id = ?)`,
    )
    .run(yo.id, id, yo.id);
  // Ya la había leído alguien más (dos cajas): no es error, ya no está pendiente.
  if (r.changes) publicar({ tipo: "notas" });
}

const cajeros = () =>
  db().prepare(`SELECT id, nombre, rol FROM empleados WHERE activo = 1 AND rol IN ('caja', 'admin') ORDER BY rol = 'admin', nombre`).all() as {
    id: number;
    nombre: string;
    rol: string;
  }[];

export const NotaSchema = z.object({
  accion: z.literal("nota.enviar"),
  texto: z.string().trim().min(1, "Escribe la nota").max(MAX_NOTA, `La nota es de máximo ${MAX_NOTA} letras`),
  /** null = todas las cajas. */
  paraEmpleadoId: z.number().int().positive().nullable(),
  imprimir: z.boolean(),
});

export function enviarNota(a: z.infer<typeof NotaSchema>, yo: Empleado): NotaCaja {
  const c = db();
  let para: { id: number; nombre: string } | null = null;
  if (a.paraEmpleadoId != null) {
    para = cajeros().find((e) => e.id === a.paraEmpleadoId) ?? null;
    if (!para) throw new ErrorDeNegocio("Esa persona no entra a Caja (o ya no está activa)");
  }
  const id = c.transaction(() => {
    const id = Number(
      c
        .prepare(`INSERT INTO notas_caja (texto, de_empleado_id, para_empleado_id, imprimir) VALUES (?, ?, ?, ?)`)
        .run(a.texto, yo.id, para?.id ?? null, a.imprimir ? 1 : 0).lastInsertRowid,
    );
    if (a.imprimir) {
      const creadaEn = c.prepare(`SELECT creada_en FROM notas_caja WHERE id = ?`).pluck().get(id) as string;
      c.prepare(`INSERT INTO trabajos_impresion (tipo, comanda_id, contenido) VALUES ('nota', NULL, ?)`).run(
        JSON.stringify({ notaId: id, texto: a.texto, de: yo.nombre, para: para?.nombre ?? null, creadaEn }),
      );
    }
    return id;
  })();
  if (a.imprimir) despertarColaImpresion();
  publicar({ tipo: "notas" });
  return nota(c.prepare(`${SELECT_NOTAS} WHERE n.id = ?`).get(id) as FilaNota);
}

// ---------- Todo lo de la pantalla ----------

export function estadoBackstage(): EstadoBackstage {
  return {
    zona: ZONA,
    tablas: tablas(),
    notas: (db().prepare(`${SELECT_NOTAS} ORDER BY n.id DESC LIMIT 30`).all() as FilaNota[]).map(nota),
    cajeros: cajeros(),
    limiteFilas: LIMITE_FILAS,
  };
}
