import "server-only";
import { z } from "zod";
import { db } from "./db";
import type { Empleado } from "./auth";
import { yaSeSirvio } from "./cocina";
import { comandaPorId } from "./comandas";
import { ErrorDeNegocio } from "./errores";
import { saldoDeCuenta } from "./cuentas";
import { publicar } from "./eventos";
import { despertarColaImpresion } from "./impresion/senal";
import type { ContenidoTraspaso } from "./impresion/plantillas";

// Mover lo pedido entre cuentas: pasar platillos, cambiar de mesa y juntar cuentas.
// Nada de esto cambia lo que se cocina ni el inventario; sólo a qué cuenta (y mesa) va.

const ahora = () => new Date().toISOString();
const pesos = (c: number) => (c / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
const id = z.number().int().positive();

export const AccionesTraspaso = [
  /** Pasar algunos platillos (o piezas) a otra cuenta abierta o a una cuenta aparte nueva en la misma mesa. */
  z.object({
    accion: z.literal("traspaso.platillos"),
    envioId: z.uuid(),
    cuentaId: id,
    destino: z.discriminatedUnion("tipo", [
      z.object({ tipo: z.literal("existente"), id }),
      z.object({ tipo: z.literal("nueva"), nombre: z.string().trim().min(1, "Escribe a nombre de quién").max(40) }),
    ]),
    items: z
      .array(z.object({ lineaId: id, cantidad: z.number().int().min(1).max(50) }))
      .min(1, "Elige qué platillos pasar")
      .max(100),
  }),
  /** La cuenta completa se va a otra mesa (se cambiaron de lugar). */
  z.object({ accion: z.literal("traspaso.mesa"), envioId: z.uuid(), cuentaId: id, mesaId: id }),
  /** Todo lo de `otraId` (rondas, pagos, descuentos) pasa a `cuentaId`; la otra queda vacía y su mesa libre. */
  z.object({ accion: z.literal("traspaso.juntar"), envioId: z.uuid(), cuentaId: id, otraId: id }),
] as const;
export type AccionTraspaso = z.infer<(typeof AccionesTraspaso)[number]>;

type FilaCuenta = { id: number; mesaId: number; mesa: string; nombre: string | null; estado: string; abiertaPor: number | null };
type Resultado = { cuentas: number[]; comandas: number[]; imprimio: boolean; destinoId: number };

const nombreDe = (c: FilaCuenta) => (c.nombre ? `${c.mesa} · ${c.nombre}` : c.mesa);

/** Ejecuta el traspaso en una transacción y avisa a todos. Devuelve la cuenta donde quedó todo. */
export function ejecutarTraspaso(a: AccionTraspaso, yo: Empleado): { cuentaId: number } {
  if (yo.rol === "cocina") throw new ErrorDeNegocio("Desde cocina no se mueven cuentas", 403);
  const r = db()
    .transaction((): Resultado => {
      const previo = db().prepare(`SELECT cuenta_destino_id AS destinoId FROM traspasos WHERE envio_id = ?`).get(a.envioId) as
        | { destinoId: number }
        | undefined;
      if (previo) return { cuentas: [], comandas: [], imprimio: false, destinoId: previo.destinoId }; // reintento
      if (a.accion === "traspaso.platillos") return pasarPlatillos(a, yo);
      if (a.accion === "traspaso.mesa") return cambiarMesa(a, yo);
      return juntar(a, yo);
    })
    .immediate();
  for (const cuentaId of new Set(r.cuentas)) publicar({ tipo: "cuenta.actualizada", cuentaId });
  for (const comandaId of new Set(r.comandas)) {
    const comanda = comandaPorId(comandaId);
    if (comanda) publicar({ tipo: "comanda.actualizada", comanda, silenciosa: true });
  }
  if (r.imprimio) despertarColaImpresion();
  return { cuentaId: r.destinoId };
}

function cuentaAbierta(cuentaId: number): FilaCuenta {
  const c = db()
    .prepare(
      `SELECT cu.id, cu.mesa_id AS mesaId, m.nombre AS mesa, cu.nombre, cu.estado, cu.abierta_por AS abiertaPor
       FROM cuentas cu JOIN mesas m ON m.id = cu.mesa_id WHERE cu.id = ?`,
    )
    .get(cuentaId) as FilaCuenta | undefined;
  if (!c) throw new ErrorDeNegocio("Esa cuenta no existe", 404);
  if (c.estado !== "abierta") throw new ErrorDeNegocio(`La cuenta de ${nombreDe(c)} ya está cerrada; recarga la pantalla`, 409);
  return c;
}

function registrar(tipo: "platillos" | "mesa" | "juntar", envioId: string, origen: FilaCuenta, destino: FilaCuenta, mesaDestino: number, detalle: unknown, yo: Empleado) {
  db()
    .prepare(
      `INSERT INTO traspasos (envio_id, tipo, cuenta_origen_id, cuenta_destino_id, mesa_origen_id, mesa_destino_id, detalle, empleado_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(envioId, tipo, origen.id, destino.id, origen.mesaId, mesaDestino, detalle == null ? null : JSON.stringify(detalle), yo.id);
}

function recalcularTotal(comandaId: number) {
  db()
    .prepare(
      `UPDATE comandas SET total_centavos =
         (SELECT coalesce(sum(precio_unitario_centavos * (cantidad - cancelada)), 0) FROM comanda_lineas WHERE comanda_id = ?)
       WHERE id = ?`,
    )
    .run(comandaId, comandaId);
}

/** Lo que cocina tiene pendiente de estas comandas, para avisarle que ahora va a otra mesa. */
function pendientesDeCocina(comandaIds: number[]): ContenidoTraspaso["comandas"] {
  return comandaIds
    .map((cid) => comandaPorId(cid)!)
    // Lo mandado hace rato ya se sirvió aunque cocina no lo haya marcado: avisarlo otra vez
    // haría que lo volvieran a preparar.
    .filter((c) => c && !c.listaEn && c.estado !== "cancelada" && !yaSeSirvio(c.creadaEn))
    .map((c) => ({
      comandaId: c.origenComandaId ?? c.id,
      lineas: c.lineas
        // Las bebidas no pasan por cocina: no hay que avisarle de ellas.
        .filter((l) => l.cantidad > l.cancelada && !l.esBebida)
        .map((l) => ({ cantidad: l.cantidad - l.cancelada, nombre: l.nombre, opciones: l.opciones.map((o) => o.nombre) })),
    }))
    .filter((c) => c.lineas.length);
}

function avisarCocina(de: string, a: string, comandas: ContenidoTraspaso["comandas"], yo: Empleado): boolean {
  if (!comandas.length) return false;
  const contenido: ContenidoTraspaso = { aviso: "traspaso", de, a, creadaEn: ahora(), pidio: yo.nombre, comandas };
  db()
    // Sin comanda_id: no debe cambiar el estado de impresión que ven los teléfonos de esa comanda.
    .prepare(`INSERT INTO trabajos_impresion (tipo, comanda_id, contenido) VALUES ('cambio', NULL, ?)`)
    .run(JSON.stringify(contenido));
  return true;
}

/** La cuenta se quedó sin nada vivo y sin pagos: se cierra sola y la mesa queda libre. */
function cerrarSiQuedoVacia(c: FilaCuenta, destinoId: number, yo: Empleado): boolean {
  const conexion = db();
  const { vivas } = conexion.prepare(`SELECT count(*) AS vivas FROM comandas WHERE cuenta_id = ? AND estado != 'cancelada'`).get(c.id) as { vivas: number };
  if (vivas > 0 || saldoDeCuenta(c.id).pagadoCentavos > 0) return false;
  conexion
    .prepare(`UPDATE cuentas SET estado = 'cancelada', cerrada_en = ?, cerrada_por = ?, unida_a = ? WHERE id = ?`)
    .run(ahora(), yo.id, destinoId, c.id);
  return true;
}

// ---------- Pasar platillos ----------

type FilaLinea = {
  id: number;
  comandaId: number;
  nombre: string;
  cantidad: number;
  cancelada: number;
  origenLineaId: number | null;
  estado: string;
  listaEn: string | null;
  listaAuto: number;
  meseroId: number | null;
  origenComandaId: number | null;
  creadaEn: string;
};

function pasarPlatillos(a: Extract<AccionTraspaso, { accion: "traspaso.platillos" }>, yo: Empleado): Resultado {
  const conexion = db();
  const origen = cuentaAbierta(a.cuentaId);
  let destino: FilaCuenta;
  if (a.destino.tipo === "existente") {
    destino = cuentaAbierta(a.destino.id);
    if (destino.id === origen.id) throw new ErrorDeNegocio("Es la misma cuenta");
  } else {
    const { lastInsertRowid } = conexion
      .prepare(`INSERT INTO cuentas (mesa_id, nombre, abierta_por) VALUES (?, ?, ?)`)
      .run(origen.mesaId, a.destino.nombre, origen.abiertaPor ?? yo.id);
    destino = cuentaAbierta(Number(lastInsertRowid));
  }

  // Cuántas piezas de cada línea (si repiten una línea, se suman).
  const piezas = new Map<number, number>();
  for (const it of a.items) piezas.set(it.lineaId, (piezas.get(it.lineaId) ?? 0) + it.cantidad);
  const lineas = conexion
    .prepare(
      `SELECT l.id, l.comanda_id AS comandaId, l.nombre_producto AS nombre, l.cantidad, l.cancelada, l.origen_linea_id AS origenLineaId,
              c.estado, c.lista_en AS listaEn, c.lista_auto AS listaAuto, c.mesero_id AS meseroId, c.origen_comanda_id AS origenComandaId, c.creada_en AS creadaEn
       FROM comanda_lineas l JOIN comandas c ON c.id = l.comanda_id WHERE c.cuenta_id = ? ORDER BY l.id`,
    )
    .all(origen.id) as FilaLinea[];
  const porId = new Map(lineas.map((l) => [l.id, l]));
  for (const [lineaId, k] of piezas) {
    const l = porId.get(lineaId);
    if (!l || l.estado === "cancelada") throw new ErrorDeNegocio("Ese platillo no es de esta cuenta; recarga la pantalla", 404);
    const quedan = l.cantidad - l.cancelada;
    if (k > quedan) throw new ErrorDeNegocio(`Sólo quedan ${quedan} de ${l.nombre}`, 409);
  }
  const conCortesia = conexion
    .prepare(
      `SELECT l.nombre_producto AS nombre FROM descuentos d JOIN comanda_lineas l ON l.id = d.linea_id
       WHERE d.quitado = 0 AND d.linea_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
    )
    .get(JSON.stringify([...piezas.keys()])) as { nombre: string } | undefined;
  if (conCortesia) {
    throw new ErrorDeNegocio(`${conCortesia.nombre} tiene cortesía. Quítala en caja, pásalo y vuelve a darla en la otra cuenta.`, 409);
  }

  const tocadas: number[] = [];
  const conMesaNueva: number[] = [];
  const cambiaMesa = destino.mesaId !== origen.mesaId;
  const porComanda = new Map<number, FilaLinea[]>();
  for (const l of lineas) {
    if (!porComanda.has(l.comandaId)) porComanda.set(l.comandaId, []);
    porComanda.get(l.comandaId)!.push(l);
  }

  for (const [comandaId, ls] of porComanda) {
    const elegidas = ls.filter((l) => piezas.has(l.id));
    if (!elegidas.length) continue;
    const vivas = ls.filter((l) => l.cantidad > l.cancelada);
    const c = ls[0];

    if (vivas.every((l) => piezas.get(l.id) === l.cantidad - l.cancelada)) {
      // Se pasa todo lo que queda de la ronda: se mueve la comanda entera (con lo cancelado).
      conexion.prepare(`UPDATE comandas SET cuenta_id = ?, mesa_id = ? WHERE id = ?`).run(destino.id, destino.mesaId, comandaId);
      tocadas.push(comandaId);
      if (cambiaMesa) conMesaNueva.push(comandaId);
      continue;
    }

    // Una parte: va a una "ronda pasada" en la otra cuenta, que apunta a la comanda de cocina.
    const { lastInsertRowid } = conexion
      .prepare(
        `INSERT INTO comandas (envio_id, mesa_id, total_centavos, mesero_id, cuenta_id, lista_en, lista_auto, origen_comanda_id, creada_en)
         VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?)`,
      )
      // Con la hora de la original: en cocina lleva el mismo tiempo esperando.
      .run(`traspaso:${a.envioId}:${comandaId}`, destino.mesaId, c.meseroId, destino.id, c.listaEn, c.listaAuto, c.origenComandaId ?? comandaId, c.creadaEn);
    const nueva = Number(lastInsertRowid);
    for (const l of elegidas) {
      const k = piezas.get(l.id)!;
      if (k === l.cantidad) {
        // La línea completa (sin cancelados): se mueve tal cual, con sus opciones y su inventario.
        conexion.prepare(`UPDATE comanda_lineas SET comanda_id = ? WHERE id = ?`).run(nueva, l.id);
      } else {
        const { lastInsertRowid: copia } = conexion
          .prepare(
            `INSERT INTO comanda_lineas (comanda_id, producto_id, nombre_producto, precio_unitario_centavos, cantidad, notas, origen_linea_id, incluido)
             SELECT ?, producto_id, nombre_producto, precio_unitario_centavos, ?, notas, coalesce(origen_linea_id, id), incluido FROM comanda_lineas WHERE id = ?`,
          )
          .run(nueva, k, l.id);
        conexion
          .prepare(
            `INSERT INTO comanda_linea_opciones (linea_id, opcion_id, grupo, nombre, precio_extra_centavos)
             SELECT ?, opcion_id, grupo, nombre, precio_extra_centavos FROM comanda_linea_opciones WHERE linea_id = ? ORDER BY id`,
          )
          .run(copia, l.id);
        conexion.prepare(`UPDATE comanda_lineas SET cantidad = cantidad - ? WHERE id = ?`).run(k, l.id);
      }
    }
    recalcularTotal(comandaId);
    recalcularTotal(nueva);
    tocadas.push(comandaId, nueva);
    if (cambiaMesa) conMesaNueva.push(nueva);
  }

  const saldo = saldoDeCuenta(origen.id);
  if (saldo.pendienteCentavos < 0) {
    throw new ErrorDeNegocio(
      `En ${nombreDe(origen)} ya pagaron ${pesos(saldo.pagadoCentavos)}; sin esos platillos quedaría pagado de más. Anula un pago primero.`,
      409,
    );
  }
  cerrarSiQuedoVacia(origen, destino.id, yo);
  registrar(
    "platillos",
    a.envioId,
    origen,
    destino,
    destino.mesaId,
    [...piezas].map(([lineaId, cantidad]) => ({ lineaId, cantidad, nombre: porId.get(lineaId)!.nombre })),
    yo,
  );
  const imprimio = avisarCocina(nombreDe(origen), nombreDe(destino), pendientesDeCocina(conMesaNueva), yo);
  return { cuentas: [origen.id, destino.id], comandas: tocadas, imprimio, destinoId: destino.id };
}

// ---------- Cambiar de mesa ----------

function cambiarMesa(a: Extract<AccionTraspaso, { accion: "traspaso.mesa" }>, yo: Empleado): Resultado {
  const conexion = db();
  const cu = cuentaAbierta(a.cuentaId);
  const mesa = conexion.prepare(`SELECT id, nombre FROM mesas WHERE id = ? AND activa = 1`).get(a.mesaId) as { id: number; nombre: string } | undefined;
  if (!mesa) throw new ErrorDeNegocio("Esa mesa ya no existe; recarga la pantalla", 404);
  if (mesa.id === cu.mesaId) throw new ErrorDeNegocio(`Ya está en ${mesa.nombre}`);

  // Si la otra mesa ya tiene cuenta, ésta llega con el nombre de su mesa anterior para distinguirlas.
  const { ocupada } = conexion.prepare(`SELECT count(*) AS ocupada FROM cuentas WHERE mesa_id = ? AND estado = 'abierta'`).get(mesa.id) as { ocupada: number };
  const nombre = cu.nombre ?? (ocupada ? cu.mesa : null);
  conexion.prepare(`UPDATE cuentas SET mesa_id = ?, nombre = ? WHERE id = ?`).run(mesa.id, nombre, cu.id);
  const comandas = (conexion.prepare(`SELECT id FROM comandas WHERE cuenta_id = ?`).all(cu.id) as { id: number }[]).map((c) => c.id);
  conexion.prepare(`UPDATE comandas SET mesa_id = ? WHERE cuenta_id = ?`).run(mesa.id, cu.id);

  const destino = cuentaAbierta(cu.id);
  registrar("mesa", a.envioId, cu, destino, mesa.id, null, yo);
  const imprimio = avisarCocina(nombreDe(cu), nombreDe(destino), pendientesDeCocina(comandas), yo);
  return { cuentas: [cu.id], comandas, imprimio, destinoId: cu.id };
}

// ---------- Juntar cuentas ----------

function juntar(a: Extract<AccionTraspaso, { accion: "traspaso.juntar" }>, yo: Empleado): Resultado {
  const conexion = db();
  const destino = cuentaAbierta(a.cuentaId);
  const otra = cuentaAbierta(a.otraId);
  if (otra.id === destino.id) throw new ErrorDeNegocio("Es la misma cuenta");
  const pct = conexion.prepare(`SELECT count(DISTINCT cuenta_id) AS n FROM descuentos WHERE cuenta_id IN (?, ?) AND tipo = 'porcentaje' AND quitado = 0`).get(destino.id, otra.id) as {
    n: number;
  };
  if (pct.n === 2) throw new ErrorDeNegocio("Las dos cuentas tienen descuento por porcentaje; quita uno en caja antes de juntarlas", 409);

  const comandas = (conexion.prepare(`SELECT id FROM comandas WHERE cuenta_id = ?`).all(otra.id) as { id: number }[]).map((c) => c.id);
  conexion.prepare(`UPDATE comandas SET cuenta_id = ?, mesa_id = ? WHERE cuenta_id = ?`).run(destino.id, destino.mesaId, otra.id);
  conexion.prepare(`UPDATE pagos SET cuenta_id = ? WHERE cuenta_id = ?`).run(destino.id, otra.id);
  conexion.prepare(`UPDATE descuentos SET cuenta_id = ? WHERE cuenta_id = ?`).run(destino.id, otra.id);
  conexion
    .prepare(`UPDATE cuentas SET estado = 'cancelada', cerrada_en = ?, cerrada_por = ?, unida_a = ? WHERE id = ?`)
    .run(ahora(), yo.id, destino.id, otra.id);

  registrar("juntar", a.envioId, otra, destino, destino.mesaId, null, yo);
  const imprimio = otra.mesaId !== destino.mesaId && avisarCocina(nombreDe(otra), nombreDe(destino), pendientesDeCocina(comandas), yo);
  return { cuentas: [otra.id, destino.id], comandas, imprimio, destinoId: destino.id };
}
