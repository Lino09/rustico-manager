// Corre UNA consulta de sólo lectura para /backstage y escribe el resultado en JSON.
// Lo lanza el servidor como proceso aparte (lib/backstage.ts): así una consulta pesada o que no
// termina nunca no frena al servidor que está atendiendo; si tarda de más, se mata el proceso.
//
//   echo '{"sql":"SELECT * FROM mesas","limite":100}' | node scripts/consulta.mjs
//
// La base se abre en modo sólo lectura y con query_only: no hay forma de escribir desde aquí.
import "./entorno.mjs";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const entrada = JSON.parse(fs.readFileSync(0, "utf8"));
const sql = String(entrada.sql ?? "");
const limite = Math.min(Math.max(Number(entrada.limite) || 500, 1), 5000);

const responder = (x) => {
  process.stdout.write(JSON.stringify(x));
  process.exitCode = x.error ? 1 : 0;
};

/** Los mensajes de SQLite que más salen, en palabras de aquí; los demás tal cual. */
function explicar(mensaje) {
  if (/more than one statement/i.test(mensaje)) return "Una consulta a la vez: quita lo que va después del primer ;";
  if (/does not return data|readonly|read-only|query_only/i.test(mensaje)) return "Aquí sólo se puede consultar (SELECT, WITH, PRAGMA table_info…): nada que cambie la base.";
  if (/must be a string|empty/i.test(mensaje)) return "Escribe una consulta.";
  return mensaje;
}

const valor = (v) => (Buffer.isBuffer(v) ? `(${v.length} bytes)` : typeof v === "bigint" ? Number(v) : v);

try {
  if (!sql.trim()) throw new Error("empty");
  const ruta = process.env.DB_PATH || path.join(process.cwd(), "data", "comandas.db");
  if (!fs.existsSync(ruta)) throw new Error(`No existe la base ${ruta}`);
  const db = new Database(ruta, { readonly: true, fileMustExist: true });
  db.pragma("query_only = ON");
  db.pragma("busy_timeout = 3000");
  const stmt = db.prepare(sql);
  if (!stmt.reader) throw new Error("does not return data");
  stmt.raw(true);
  const columnas = stmt.columns().map((c) => ({ nombre: c.name, tabla: c.table ?? null, columna: c.column ?? null }));
  const filas = [];
  let truncado = false;
  const inicio = performance.now();
  for (const fila of stmt.iterate()) {
    if (filas.length === limite) {
      truncado = true;
      break;
    }
    filas.push(fila.map(valor));
  }
  const ms = Math.round(performance.now() - inicio);
  db.close();
  responder({ columnas, filas, truncado, ms });
} catch (e) {
  responder({ error: explicar(e instanceof Error ? e.message : String(e)) });
}
