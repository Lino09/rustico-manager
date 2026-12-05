import "server-only";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { migrar } from "./migraciones.mjs";

export type DB = Database.Database;

// turbopackIgnore: sin esto Turbopack toma data/ como dependencia de cada ruta;
// en dev la vigila (y cada escritura de SQLite recarga la página) y en el build la rastrea.
const RUTA_DB =
  process.env.DB_PATH ?? path.join(/* turbopackIgnore: true */ process.cwd(), "data", "comandas.db");

function abrir(): DB {
  fs.mkdirSync(path.dirname(RUTA_DB), { recursive: true });
  const db = new Database(RUTA_DB);
  db.pragma("journal_mode = WAL");
  // FULL: lo que ya se confirmó (un cobro, un corte) sobrevive aunque se vaya la luz o se
  // congele la máquina. NORMAL sólo aguanta que se caiga el proceso; con el volumen de un
  // restaurante la diferencia de velocidad no se nota.
  db.pragma("synchronous = FULL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrar(db);
  return db;
}

// Una sola conexión por proceso, también entre recargas de `next dev`.
const g = globalThis as unknown as { __comandasDb?: DB };

export function db(): DB {
  g.__comandasDb ??= abrir();
  return g.__comandasDb;
}
