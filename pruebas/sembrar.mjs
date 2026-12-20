// Llena una base ya migrada con días de ventas cobradas, para probar con volumen real (y medir).
// Uso desde una prueba: sembrar(dbPath, { dias, porDia }). Desde la terminal:
//   node pruebas/sembrar.mjs data/copia.db 365 120
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/**
 * Siembra `dias` días hacia atrás (sin hoy), `porDia` cuentas cobradas por día: 1–3 rondas de
 * 1–4 platillos, su ticket de cocina y el de la cuenta, un pago y, en una de cada diez, un
 * descuento (cortesía de un platillo, porcentaje o monto). Determinista: misma semilla, mismos datos.
 * @returns {{ cuentas: number, comandas: number, lineas: number, trabajos: number, pagos: number, descuentos: number }}
 */
export function sembrar(ruta, { dias = 60, porDia = 120, semilla = 42 } = {}) {
  const Database = require("better-sqlite3");
  const db = new Database(ruta);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  try {
    const productos = db.prepare("SELECT id, nombre, precio_centavos AS precio FROM productos WHERE activo = 1").all();
    const mesas = db.prepare("SELECT id, nombre FROM mesas").all();
    const emp = db.prepare("SELECT id, nombre, rol FROM empleados WHERE activo = 1").all();
    const meseros = emp.filter((e) => e.rol === "mesero");
    const cajero = emp.find((e) => e.rol === "caja") ?? emp[0];
    if (!productos.length || !mesas.length || !meseros.length || !cajero) throw new Error("La base necesita platillos, mesas, un mesero y un cajero");

    let rnd = semilla;
    const r = () => (rnd = (rnd * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const elegir = (a) => a[Math.floor(r() * a.length)];
    const iso = (ms) => new Date(ms).toISOString();
    const ins = {
      turno: db.prepare("INSERT INTO turnos (abierto_en, abierto_por, fondo_centavos, cerrado_en, cerrado_por, efectivo_contado_centavos) VALUES (?, ?, 50000, ?, ?, 0)"),
      cuenta: db.prepare(
        "INSERT INTO cuentas (mesa_id, estado, abierta_en, abierta_por, cerrada_en, cerrada_por, personas) VALUES (?, 'cerrada', ?, ?, ?, ?, ?)",
      ),
      comanda: db.prepare(
        "INSERT INTO comandas (envio_id, mesa_id, estado, total_centavos, creada_en, mesero_id, cuenta_id, lista_en) VALUES (?, ?, 'abierta', ?, ?, ?, ?, ?)",
      ),
      linea: db.prepare("INSERT INTO comanda_lineas (comanda_id, producto_id, nombre_producto, precio_unitario_centavos, cantidad, notas) VALUES (?, ?, ?, ?, ?, ?)"),
      pago: db.prepare(
        "INSERT INTO pagos (envio_id, cuenta_id, turno_id, metodo, monto_centavos, propina_centavos, empleado_id, creado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ),
      descuento: db.prepare(
        `INSERT INTO descuentos (envio_id, cuenta_id, tipo, porcentaje, monto_centavos, linea_id, cantidad, motivo, empleado_id, autorizo_id, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Cliente frecuente', ?, ?, ?)`,
      ),
      trabajo: db.prepare(
        "INSERT INTO trabajos_impresion (tipo, comanda_id, contenido, estado, creado_en, impreso_en, siguiente_intento_en) VALUES (?, ?, ?, 'impreso', ?, ?, ?)",
      ),
    };
    const DIA = 86_400_000;
    // Medianoche UTC de hace `dias` días + 14 h ≈ 8:00 en México: todo queda en días ya cerrados.
    const primero = Math.floor(Date.now() / DIA) * DIA - dias * DIA + 14 * 3_600_000;
    let uid = 0;
    const id = () => `sembrado-${semilla}-${++uid}`;
    db.transaction(() => {
      for (let d = 0; d < dias; d++) {
        const base = primero + d * DIA;
        const turno = Number(ins.turno.run(iso(base), cajero.id, iso(base + 15 * 3_600_000), cajero.id).lastInsertRowid);
        for (let k = 0; k < porDia; k++) {
          const abierta = base + Math.floor(r() * 13 * 3_600_000);
          const cerrada = abierta + 3_600_000;
          const mesa = elegir(mesas);
          const mesero = elegir(meseros);
          const cuenta = Number(ins.cuenta.run(mesa.id, iso(abierta), mesero.id, iso(cerrada), cajero.id, 1 + Math.floor(r() * 4)).lastInsertRowid);
          let total = 0;
          let primeraLinea = null;
          const rondas = 1 + Math.floor(r() * 3);
          for (let j = 0; j < rondas; j++) {
            const en = abierta + j * 900_000;
            const lineas = Array.from({ length: 1 + Math.floor(r() * 4) }, () => ({ p: elegir(productos), n: 1 + Math.floor(r() * 3) }));
            const subtotal = lineas.reduce((s, l) => s + l.p.precio * l.n, 0);
            total += subtotal;
            const comanda = Number(ins.comanda.run(id(), mesa.id, subtotal, iso(en), mesero.id, cuenta, iso(en + 600_000)).lastInsertRowid);
            for (const l of lineas) {
              const lineaId = Number(ins.linea.run(comanda, l.p.id, l.p.nombre, l.p.precio, l.n, r() < 0.15 ? "sin cebolla" : null).lastInsertRowid);
              primeraLinea ??= { id: lineaId, precio: l.p.precio };
            }
            const contenido = {
              comandaId: comanda,
              mesa: mesa.nombre,
              creadaEn: iso(en),
              mesero: mesero.nombre,
              cuenta: null,
              ronda: j + 1,
              lineas: lineas.map((l) => ({ cantidad: l.n, nombre: l.p.nombre, notas: null, opciones: [] })),
            };
            ins.trabajo.run("comanda", comanda, JSON.stringify(contenido), iso(en), iso(en + 2000), iso(en));
          }
          // Una de cada diez con descuento: lo que se cobra es lo que queda.
          let aPagar = total;
          if (r() < 0.1) {
            const tipo = elegir(["cortesia", "porcentaje", "monto"]);
            if (tipo === "cortesia") {
              ins.descuento.run(id(), cuenta, tipo, null, null, primeraLinea.id, 1, cajero.id, cajero.id, iso(cerrada - 120_000));
              aPagar -= primeraLinea.precio;
            } else if (tipo === "porcentaje") {
              ins.descuento.run(id(), cuenta, tipo, 10, null, null, null, cajero.id, cajero.id, iso(cerrada - 120_000));
              aPagar -= Math.round(total * 0.1);
            } else {
              const monto = Math.min(5_000, total);
              ins.descuento.run(id(), cuenta, tipo, null, monto, null, null, cajero.id, cajero.id, iso(cerrada - 120_000));
              aPagar -= monto;
            }
          }
          const cuentaTicket = { restaurante: "R", cuentaId: cuenta, mesa: mesa.nombre, cuenta: null, mesero: mesero.nombre, impresaEn: iso(cerrada), lineas: [], totalCentavos: aPagar, pagos: [], pendienteCentavos: aPagar };
          ins.trabajo.run("cuenta", null, JSON.stringify(cuentaTicket), iso(cerrada - 60_000), iso(cerrada - 58_000), iso(cerrada));
          if (aPagar > 0) ins.pago.run(id(), cuenta, turno, elegir(["efectivo", "tarjeta", "transferencia"]), aPagar, Math.round(aPagar * 0.1), cajero.id, iso(cerrada));
        }
      }
    })();
    const n = (t) => db.prepare(`SELECT count(*) AS n FROM ${t} WHERE id > 0`).get().n;
    return { cuentas: n("cuentas"), comandas: n("comandas"), lineas: n("comanda_lineas"), trabajos: n("trabajos_impresion"), pagos: n("pagos"), descuentos: n("descuentos") };
  } finally {
    db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [ruta, dias = "365", porDia = "120"] = process.argv.slice(2);
  if (!ruta) {
    console.error("Uso: node pruebas/sembrar.mjs <base.db> [dias] [cuentasPorDia]  (nunca sobre data/comandas.db)");
    process.exit(1);
  }
  if (/(^|[\\/])data[\\/]comandas\.db$/.test(ruta)) {
    console.error("Ésa es la base del restaurante: siembra en una copia.");
    process.exit(1);
  }
  console.log(sembrar(ruta, { dias: Number(dias), porDia: Number(porDia) }));
}
