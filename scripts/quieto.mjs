// ¿Se puede reiniciar el servidor ahora sin estorbar? Lo pregunta la actualización automática
// (deploy/actualizar.sh auto) antes de cambiar de versión. Sale con 0 si está quieto; si no, con 1
// y dice por qué en una línea.
//
// Quieto = nadie ha pedido, cobrado ni abierto o cerrado una cuenta en los últimos 20 minutos, y
// no hay cuentas abiertas. Una cuenta que se quedó abierta por olvido no frena la actualización
// para siempre: de 3 a 6 de la mañana (hora del restaurante) basta con los 20 minutos sin movimiento.
// Reiniciar no pierde nada (las colas de impresión siguen y los teléfonos reenvían), pero se ve
// "Sin conexión" unos segundos: mejor que no le toque a nadie a media orden.
import "./entorno.mjs";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export const SIN_MOVIMIENTO_MIN = 20;
export const MADRUGADA = [3, 6]; // de 3:00 a 5:59

/** null si se puede reiniciar; si no, el motivo. Sólo lee tablas que existen desde la primera versión. */
export function motivoParaEsperar(db, ahora = new Date(), zona = process.env.RESTAURANTE_TZ || "America/Mexico_City") {
  const desde = new Date(ahora.getTime() - SIN_MOVIMIENTO_MIN * 60_000).toISOString();
  const { ultimo } = db
    .prepare(
      `SELECT max(t) AS ultimo FROM (
         SELECT max(creada_en) AS t FROM comandas
         UNION ALL SELECT max(creado_en) FROM pagos
         UNION ALL SELECT max(abierta_en) FROM cuentas
         UNION ALL SELECT max(cerrada_en) FROM cuentas)`,
    )
    .get();
  if (ultimo && ultimo > desde) {
    const min = Math.max(0, Math.round((ahora.getTime() - Date.parse(ultimo)) / 60_000));
    return `hubo movimiento hace ${min} min`;
  }
  const { abiertas } = db.prepare("SELECT count(*) AS abiertas FROM cuentas WHERE estado = 'abierta'").get();
  if (abiertas > 0) {
    const hora = Number(new Intl.DateTimeFormat("en-US", { timeZone: zona, hour: "numeric", hourCycle: "h23" }).format(ahora));
    if (hora < MADRUGADA[0] || hora >= MADRUGADA[1]) return `hay ${abiertas} ${abiertas === 1 ? "cuenta abierta" : "cuentas abiertas"}`;
  }
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const ruta = process.env.DB_PATH || path.join(process.cwd(), "data", "comandas.db");
  if (!fs.existsSync(ruta)) {
    console.log("quieto (todavía no hay base)");
    process.exit(0);
  }
  const db = new Database(ruta, { readonly: true });
  db.pragma("busy_timeout = 5000");
  const motivo = motivoParaEsperar(db);
  db.close();
  console.log(motivo ?? "quieto");
  process.exit(motivo ? 1 : 0);
}
