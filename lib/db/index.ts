import "server-only";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { migraciones } from "./migraciones";

export type DB = Database.Database;

// turbopackIgnore: sin esto Turbopack toma data/ como dependencia de cada ruta;
// en dev la vigila (y cada escritura de SQLite recarga la página) y en el build la rastrea.
const RUTA_DB =
  process.env.DB_PATH ?? path.join(/* turbopackIgnore: true */ process.cwd(), "data", "comandas.db");

function abrir(): DB {
  fs.mkdirSync(path.dirname(RUTA_DB), { recursive: true });
  const db = new Database(RUTA_DB);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL"); // con WAL sigue siendo seguro ante caídas del proceso
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrar(db);
  return db;
}

function migrar(db: DB) {
  const actual = db.pragma("user_version", { simple: true }) as number;
  for (let v = actual; v < migraciones.length; v++) {
    db.transaction(() => {
      db.exec(migraciones[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
    console.log(`[db] migración ${v + 1} aplicada`);
  }
}

// Una sola conexión por proceso, también entre recargas de `next dev`.
const g = globalThis as unknown as { __comandasDb?: DB };

export function db(): DB {
  g.__comandasDb ??= abrir();
  return g.__comandasDb;
}
