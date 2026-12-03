import "server-only";
import { db } from "./db";
import { ErrorDeNegocio } from "./errores";
import { listarCuentasAbiertas, listarCuentasCerradas, type Cuenta } from "./cuentas";
import { resumenDescuentos, resumenTurno, turnoAbierto } from "./caja";
import { efectivoEsperado } from "./efectivo";
import { METODOS_PAGO, NOMBRE_METODO, type MetodoPago, type ResumenTurno } from "./caja-tipos";
import {
  diaDeNegocio,
  diasEntre,
  esFecha,
  fechaHoraLocal,
  fechasDePeriodo,
  HORA_INICIO_DIA,
  horaLocal,
  PERIODOS,
  rangoDeDias,
  sumarDias,
  type Periodo,
} from "./fechas";
import type { Reporte, TipoCsv, TurnoListado } from "./reportes-tipos";

/** Un reporte abarca a lo más un año. */
export const MAX_DIAS = 366;

// ---------- Periodo ----------

/** Lee ?periodo=hoy|ayer|… o ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD (sin nada: hoy). */
export function resolverPeriodo(params: URLSearchParams): { desde: string; hasta: string } {
  const periodo = params.get("periodo");
  const desde = params.get("desde");
  if (periodo || !desde) {
    const p = (periodo ?? "hoy") as Periodo;
    if (!PERIODOS.includes(p)) throw new ErrorDeNegocio("Periodo desconocido", 400);
    return fechasDePeriodo(p);
  }
  const hasta = params.get("hasta") || desde;
  if (!esFecha(desde) || !esFecha(hasta)) throw new ErrorDeNegocio("Fechas inválidas: usa AAAA-MM-DD", 400);
  if (hasta < desde) throw new ErrorDeNegocio("La fecha final es antes que la inicial", 400);
  if (diasEntre(desde, hasta) >= MAX_DIAS) throw new ErrorDeNegocio("Elige a lo más un año", 400);
  return { desde, hasta };
}

/** Los instantes ISO del periodo; `hastaIncl` para las consultas que comparan con <=. */
function rango(desde: string, hasta: string) {
  const r = rangoDeDias(desde, hasta);
  return { ...r, hastaIncl: new Date(Date.parse(r.hastaIso) - 1).toISOString() };
}

// ---------- Lo pedido en el periodo ----------

type LineaPedida = {
  productoId: number;
  nombre: string;
  categoria: string | null;
  precio: number;
  cantidad: number;
  /** La comanda de cocina original (una "ronda pasada" cuenta como la misma). */
  comandaRaiz: number;
  cuentaId: number | null;
  mesero: string;
  creadaEn: string;
};

/** Líneas de las comandas pedidas en el periodo, con las piezas que quedaron (sin canceladas). */
function lineasPedidas(desdeIso: string, hastaIso: string): LineaPedida[] {
  return db()
    .prepare(
      `SELECT l.producto_id AS productoId, coalesce(p.nombre, l.nombre_producto) AS nombre, cat.nombre AS categoria,
              l.precio_unitario_centavos AS precio, l.cantidad - l.cancelada AS cantidad,
              coalesce(co.origen_comanda_id, co.id) AS comandaRaiz, co.cuenta_id AS cuentaId,
              coalesce(e.nombre, '(sin mesero)') AS mesero, co.creada_en AS creadaEn
       FROM comanda_lineas l
       JOIN comandas co ON co.id = l.comanda_id
       LEFT JOIN productos p ON p.id = l.producto_id
       LEFT JOIN categorias cat ON cat.id = p.categoria_id
       LEFT JOIN empleados e ON e.id = co.mesero_id
       WHERE co.creada_en >= ? AND co.creada_en < ? AND l.cantidad > l.cancelada`,
    )
    .all(desdeIso, hastaIso) as LineaPedida[];
}

function platillosDe(lineas: LineaPedida[]): Reporte["platillos"] {
  const porProducto = new Map<number, Reporte["platillos"][number]>();
  for (const l of lineas) {
    const x = porProducto.get(l.productoId) ?? { productoId: l.productoId, nombre: l.nombre, categoria: l.categoria, cantidad: 0, importeCentavos: 0 };
    x.cantidad += l.cantidad;
    x.importeCentavos += l.precio * l.cantidad;
    porProducto.set(l.productoId, x);
  }
  return [...porProducto.values()].sort((a, b) => b.cantidad - a.cantidad || b.importeCentavos - a.importeCentavos || a.nombre.localeCompare(b.nombre, "es"));
}

function meserosDe(lineas: LineaPedida[]): Reporte["meseros"] {
  const porMesero = new Map<string, { comandas: Set<number>; cuentas: Set<number>; importeCentavos: number }>();
  for (const l of lineas) {
    const x = porMesero.get(l.mesero) ?? { comandas: new Set(), cuentas: new Set(), importeCentavos: 0 };
    x.comandas.add(l.comandaRaiz);
    if (l.cuentaId != null) x.cuentas.add(l.cuentaId);
    x.importeCentavos += l.precio * l.cantidad;
    porMesero.set(l.mesero, x);
  }
  return [...porMesero.entries()]
    .map(([mesero, x]) => ({ mesero, comandas: x.comandas.size, cuentas: x.cuentas.size, importeCentavos: x.importeCentavos }))
    .sort((a, b) => b.importeCentavos - a.importeCentavos);
}

function porHoraDe(lineas: LineaPedida[]): Reporte["porHora"] {
  const horas = Array.from({ length: 24 }, () => ({ comandas: new Set<number>(), importeCentavos: 0 }));
  for (const l of lineas) {
    const h = horas[horaLocal(l.creadaEn)];
    h.comandas.add(l.comandaRaiz);
    h.importeCentavos += l.precio * l.cantidad;
  }
  // El día empieza a la hora de inicio: la madrugada va al final.
  const orden = Array.from({ length: 24 }, (_, i) => (i + HORA_INICIO_DIA) % 24);
  const filas = orden.map((hora) => ({ hora, comandas: horas[hora].comandas.size, importeCentavos: horas[hora].importeCentavos }));
  const primera = filas.findIndex((f) => f.comandas > 0);
  if (primera < 0) return [];
  const ultima = filas.findLastIndex((f) => f.comandas > 0);
  return filas.slice(primera, ultima + 1);
}

// ---------- Turnos ----------

/** Turnos que estuvieron abiertos en algún momento del periodo, el más reciente primero. */
function turnosDe(desdeIso: string, hastaIso: string): TurnoListado[] {
  const filas = db()
    .prepare(
      `SELECT t.id, t.abierto_en AS abiertoEn, a.nombre AS abiertoPor, t.cerrado_en AS cerradoEn, c.nombre AS cerradoPor,
              t.efectivo_contado_centavos AS contado,
              coalesce((SELECT sum(monto_centavos) FROM pagos WHERE turno_id = t.id AND anulado = 0), 0) AS ventasCentavos,
              coalesce((SELECT sum(propina_centavos) FROM pagos WHERE turno_id = t.id AND anulado = 0), 0) AS propinasCentavos,
              (SELECT count(DISTINCT cuenta_id) FROM pagos WHERE turno_id = t.id AND anulado = 0) AS cuentas
       FROM turnos t JOIN empleados a ON a.id = t.abierto_por LEFT JOIN empleados c ON c.id = t.cerrado_por
       WHERE t.abierto_en < ? AND (t.cerrado_en IS NULL OR t.cerrado_en >= ?)
       ORDER BY t.abierto_en DESC`,
    )
    .all(hastaIso, desdeIso) as (Omit<TurnoListado, "diferenciaCentavos"> & { contado: number | null })[];
  return filas.map(({ contado, ...t }) => ({ ...t, diferenciaCentavos: contado == null ? null : contado - efectivoEsperado(t.id) }));
}

/** El resumen completo de un turno (lo mismo que el ticket de corte). */
export function detalleTurno(turnoId: number): ResumenTurno {
  return resumenTurno(turnoId, turnoAbierto()?.id === turnoId);
}

// ---------- Reporte del cierre (PDF) ----------

/** Todo lo que lleva el PDF del cierre de un turno. */
export type DatosCierre = {
  resumen: ResumenTurno;
  /** Día de negocio en que se abrió el turno. */
  dia: string;
  ticketPromedioCentavos: number | null;
  cancelaciones: {
    creadaEn: string;
    mesa: string;
    cuenta: string | null;
    que: string;
    cantidad: number | null;
    motivo: string;
    pidio: string;
    autorizo: string;
    montoCentavos: number;
    preparada: number | null;
  }[];
  anulados: { creadoEn: string; mesa: string; metodo: MetodoPago; montoCentavos: number; motivo: string | null; anulo: string | null }[];
  platillos: Reporte["platillos"];
  meseros: Reporte["meseros"];
  pocoInventario: Reporte["pocoInventario"];
};

export function datosCierre(turnoId: number): DatosCierre {
  const c = db();
  const resumen = resumenTurno(turnoId, false);
  const { turno } = resumen;
  if (!turno.cerradoEn) throw new ErrorDeNegocio("El turno sigue abierto: el reporte se descarga al cerrarlo", 409);

  const cancelaciones = c
    .prepare(
      `SELECT x.creada_en AS creadaEn, m.nombre AS mesa, cu.nombre AS cuenta,
              coalesce(l.nombre_producto, 'Ronda completa') AS que, x.cantidad, x.motivo,
              e.nombre AS pidio, a.nombre AS autorizo, x.monto_centavos AS montoCentavos, x.preparada
       FROM cancelaciones x
       JOIN comandas co ON co.id = x.comanda_id
       JOIN mesas m ON m.id = co.mesa_id
       LEFT JOIN cuentas cu ON cu.id = co.cuenta_id
       LEFT JOIN comanda_lineas l ON l.id = x.linea_id
       JOIN empleados e ON e.id = x.empleado_id
       JOIN empleados a ON a.id = x.autorizo_id
       WHERE x.creada_en >= ? AND x.creada_en <= ?
       ORDER BY x.creada_en, x.id`,
    )
    .all(turno.abiertoEn, turno.cerradoEn) as DatosCierre["cancelaciones"];
  const anulados = c
    .prepare(
      `SELECT p.creado_en AS creadoEn, m.nombre AS mesa, p.metodo, p.monto_centavos AS montoCentavos,
              p.anulado_motivo AS motivo, a.nombre AS anulo
       FROM pagos p
       JOIN cuentas cu ON cu.id = p.cuenta_id
       JOIN mesas m ON m.id = cu.mesa_id
       LEFT JOIN empleados a ON a.id = p.anulado_por
       WHERE p.turno_id = ? AND p.anulado = 1
       ORDER BY p.creado_en, p.id`,
    )
    .all(turnoId) as DatosCierre["anulados"];

  // Lo que se pidió mientras estuvo abierto el turno.
  const lineas = lineasPedidas(turno.abiertoEn, turno.cerradoEn);
  return {
    resumen,
    dia: diaDeNegocio(turno.abiertoEn),
    ticketPromedioCentavos: resumen.cuentasCobradas ? Math.round(resumen.ventasCentavos / resumen.cuentasCobradas) : null,
    cancelaciones,
    anulados,
    platillos: platillosDe(lineas),
    meseros: meserosDe(lineas),
    pocoInventario: insumosBajos(),
  };
}

function insumosBajos(): Reporte["pocoInventario"] {
  return db()
    .prepare(
      `SELECT id, nombre, unidad, stock, minimo FROM insumos
       WHERE activo = 1 AND minimo > 0 AND stock <= minimo ORDER BY stock / minimo, nombre`,
    )
    .all() as Reporte["pocoInventario"];
}

// ---------- Reporte ----------

type PagoFila = { metodo: MetodoPago; monto: number; propina: number; creadoEn: string };

export function reporte(desde: string, hasta: string): Reporte {
  const c = db();
  const { desdeIso, hastaIso, hastaIncl } = rango(desde, hasta);
  const hoy = diaDeNegocio(Date.now());

  const pagos = c
    .prepare(
      `SELECT metodo, monto_centavos AS monto, propina_centavos AS propina, creado_en AS creadoEn
       FROM pagos WHERE anulado = 0 AND creado_en >= ? AND creado_en < ?`,
    )
    .all(desdeIso, hastaIso) as PagoFila[];
  const porMetodo = METODOS_PAGO.map((metodo) => {
    const ps = pagos.filter((p) => p.metodo === metodo);
    return { metodo, pagos: ps.length, montoCentavos: suma(ps, (p) => p.monto), propinaCentavos: suma(ps, (p) => p.propina) };
  });

  const anulados = c
    .prepare(`SELECT count(*) AS cantidad, coalesce(sum(monto_centavos), 0) AS montoCentavos FROM pagos WHERE anulado = 1 AND creado_en >= ? AND creado_en < ?`)
    .get(desdeIso, hastaIso) as Reporte["anulados"];
  const cancelaciones = c
    .prepare(`SELECT count(*) AS cantidad, coalesce(sum(monto_centavos), 0) AS montoCentavos FROM cancelaciones WHERE creada_en >= ? AND creada_en < ?`)
    .get(desdeIso, hastaIso) as Reporte["cancelaciones"];

  const cerradas = listarCuentasCerradas(desdeIso, hastaIncl);
  const conPago = cerradas.filter((cu) => cu.aPagarCentavos > 0);

  const porDia: Reporte["porDia"] = [];
  if (desde !== hasta) {
    const dias = new Map<string, { ventasCentavos: number; cuentas: number }>();
    for (let f = desde; f <= hasta; f = sumarDias(f, 1)) dias.set(f, { ventasCentavos: 0, cuentas: 0 });
    for (const p of pagos) {
      const d = dias.get(diaDeNegocio(p.creadoEn));
      if (d) d.ventasCentavos += p.monto;
    }
    for (const cu of conPago) {
      const d = dias.get(diaDeNegocio(cu.cerradaEn!));
      if (d) d.cuentas++;
    }
    for (const [fecha, d] of dias) porDia.push({ fecha, ...d });
  }

  const lineas = lineasPedidas(desdeIso, hastaIso);
  let enCurso: Reporte["enCurso"] = null;
  if (desde <= hoy && hoy <= hasta) {
    const abiertas = listarCuentasAbiertas();
    enCurso = { cuentas: abiertas.length, pendienteCentavos: suma(abiertas, (cu) => cu.pendienteCentavos), turnoAbierto: !!turnoAbierto() };
  }

  return {
    desde,
    hasta,
    hoy,
    horaInicioDia: HORA_INICIO_DIA,
    ventasCentavos: suma(porMetodo, (m) => m.montoCentavos),
    propinasCentavos: suma(porMetodo, (m) => m.propinaCentavos),
    porMetodo,
    cuentas: conPago.length,
    ticketPromedioCentavos: conPago.length ? Math.round(suma(conPago, (cu) => cu.aPagarCentavos) / conPago.length) : null,
    descuentos: resumenDescuentos(cerradas),
    cancelaciones,
    anulados,
    porDia,
    porHora: porHoraDe(lineas),
    platillos: platillosDe(lineas),
    meseros: meserosDe(lineas),
    turnos: turnosDe(desdeIso, hastaIso),
    enCurso,
    pocoInventario: insumosBajos(),
  };
}

function suma<T>(xs: T[], f: (x: T) => number): number {
  return xs.reduce((s, x) => s + f(x), 0);
}

// ---------- Hojas de cálculo (CSV) ----------

type Celda = string | number | null | undefined;

/** Texto que empieza con = + − @ se escribe con ' para que Excel no lo tome como fórmula. */
function celda(v: Celda): string {
  if (v == null) return "";
  if (typeof v === "number") return String(v);
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** Con BOM para que Excel abra bien acentos y ñ. */
function hoja(encabezados: string[], filas: Celda[][]): string {
  return "﻿" + [encabezados, ...filas].map((f) => f.map(celda).join(",")).join("\r\n") + "\r\n";
}

const $ = (centavos: number | null) => (centavos == null ? null : centavos / 100);
const siNo = (b: unknown) => (b ? "sí" : "no");
const NOMBRE_TIPO_DESCUENTO = { porcentaje: "Porcentaje", monto: "Monto", cortesia: "Cortesía" } as const;

export function nombreArchivoCsv(tipo: TipoCsv, desde: string, hasta: string): string {
  return `rustico-${tipo}-${desde}${desde === hasta ? "" : `_a_${hasta}`}.csv`;
}

export function hojaCsv(tipo: TipoCsv, desde: string, hasta: string): string {
  const c = db();
  const { desdeIso, hastaIso, hastaIncl } = rango(desde, hasta);
  const cerradas = (): Cuenta[] => listarCuentasCerradas(desdeIso, hastaIncl).reverse();

  switch (tipo) {
    case "pagos": {
      const filas = c
        .prepare(
          `SELECT p.id, p.creado_en AS creadoEn, p.turno_id AS turnoId, p.cuenta_id AS cuentaId, m.nombre AS mesa, cu.nombre AS aparte,
                  p.metodo, p.monto_centavos AS monto, p.propina_centavos AS propina, p.recibido_centavos AS recibido,
                  e.nombre AS cobro, p.anulado, an.nombre AS anulo, p.anulado_motivo AS motivo
           FROM pagos p JOIN cuentas cu ON cu.id = p.cuenta_id JOIN mesas m ON m.id = cu.mesa_id
           JOIN empleados e ON e.id = p.empleado_id LEFT JOIN empleados an ON an.id = p.anulado_por
           WHERE p.creado_en >= ? AND p.creado_en < ? ORDER BY p.id`,
        )
        .all(desdeIso, hastaIso) as {
        id: number; creadoEn: string; turnoId: number; cuentaId: number; mesa: string; aparte: string | null; metodo: MetodoPago;
        monto: number; propina: number; recibido: number | null; cobro: string; anulado: number; anulo: string | null; motivo: string | null;
      }[];
      return hoja(
        ["Pago", "Fecha", "Turno", "Cuenta", "Mesa", "Cuenta aparte", "Método", "Monto", "Propina", "Recibido", "Cobró", "Anulado", "Anuló", "Motivo de anulación"],
        filas.map((p) => [p.id, fechaHoraLocal(p.creadoEn), p.turnoId, p.cuentaId, p.mesa, p.aparte, NOMBRE_METODO[p.metodo], $(p.monto), $(p.propina), $(p.recibido), p.cobro, siNo(p.anulado), p.anulo, p.motivo]),
      );
    }

    case "cuentas":
      return hoja(
        ["Cuenta", "Mesa", "Cuenta aparte", "Abierta", "Cerrada", "Mesero", "Rondas", "Subtotal", "Descuentos", "Total", "Pagado", "Propina", "Efectivo", "Tarjeta", "Transferencia"],
        cerradas().map((cu) => {
          const porMetodo = (m: MetodoPago) => $(suma(cu.pagos.filter((p) => p.metodo === m), (p) => p.montoCentavos));
          return [
            cu.id, cu.mesa, cu.nombre, fechaHoraLocal(cu.abiertaEn), fechaHoraLocal(cu.cerradaEn), cu.mesero,
            cu.comandas.filter((x) => x.estado !== "cancelada").length,
            $(cu.totalCentavos), $(cu.descuentoCentavos), $(cu.aPagarCentavos), $(cu.pagadoCentavos), $(suma(cu.pagos, (p) => p.propinaCentavos)),
            porMetodo("efectivo"), porMetodo("tarjeta"), porMetodo("transferencia"),
          ];
        }),
      );

    case "platillos":
      return hoja(
        ["Platillo", "Categoría", "Cantidad", "Importe"],
        platillosDe(lineasPedidas(desdeIso, hastaIso)).map((p) => [p.nombre, p.categoria, p.cantidad, $(p.importeCentavos)]),
      );

    case "descuentos":
      return hoja(
        ["Fecha", "Cuenta", "Mesa", "Tipo", "Detalle", "Motivo", "Monto", "Pidió", "Autorizó"],
        cerradas().flatMap((cu) =>
          cu.descuentos
            .filter((d) => d.montoCentavos > 0)
            .map((d) => [fechaHoraLocal(d.creadoEn), cu.id, cu.mesa, NOMBRE_TIPO_DESCUENTO[d.tipo], d.descripcion, d.motivo, $(d.montoCentavos), d.empleado, d.autorizo]),
        ),
      );

    case "cancelaciones": {
      const filas = c
        .prepare(
          `SELECT ca.creada_en AS creadaEn, ca.comanda_id AS comandaId, m.nombre AS mesa, l.nombre_producto AS platillo,
                  ca.cantidad, ca.monto_centavos AS monto, ca.motivo, e.nombre AS pidio, a.nombre AS autorizo
           FROM cancelaciones ca JOIN comandas co ON co.id = ca.comanda_id JOIN mesas m ON m.id = co.mesa_id
           LEFT JOIN comanda_lineas l ON l.id = ca.linea_id
           JOIN empleados e ON e.id = ca.empleado_id JOIN empleados a ON a.id = ca.autorizo_id
           WHERE ca.creada_en >= ? AND ca.creada_en < ? ORDER BY ca.id`,
        )
        .all(desdeIso, hastaIso) as {
        creadaEn: string; comandaId: number; mesa: string; platillo: string | null; cantidad: number; monto: number; motivo: string; pidio: string; autorizo: string;
      }[];
      return hoja(
        ["Fecha", "Comanda", "Mesa", "Platillo", "Cantidad", "Monto", "Motivo", "Pidió", "Autorizó"],
        filas.map((x) => [fechaHoraLocal(x.creadaEn), x.comandaId, x.mesa, x.platillo ?? "Comanda completa", x.cantidad, $(x.monto), x.motivo, x.pidio, x.autorizo]),
      );
    }

    case "efectivo": {
      const filas = c
        .prepare(
          `SELECT mc.creado_en AS creadoEn, mc.turno_id AS turnoId, mc.tipo, mc.monto_centavos AS monto, mc.motivo,
                  e.nombre AS quien, mc.movimiento_inventario_id IS NOT NULL AS deCompra, mc.anulado, an.nombre AS anulo
           FROM movimientos_caja mc JOIN empleados e ON e.id = mc.empleado_id LEFT JOIN empleados an ON an.id = mc.anulado_por
           WHERE mc.creado_en >= ? AND mc.creado_en < ? ORDER BY mc.id`,
        )
        .all(desdeIso, hastaIso) as {
        creadoEn: string; turnoId: number; tipo: "entrada" | "salida"; monto: number; motivo: string; quien: string; deCompra: number; anulado: number; anulo: string | null;
      }[];
      return hoja(
        ["Fecha", "Turno", "Tipo", "Monto", "Motivo", "Quién", "Compra de inventario", "Anulado", "Anuló"],
        filas.map((x) => [fechaHoraLocal(x.creadoEn), x.turnoId, x.tipo === "salida" ? "Salida" : "Entrada", $(x.monto), x.motivo, x.quien, siNo(x.deCompra), siNo(x.anulado), x.anulo]),
      );
    }

    case "cortes":
      return hoja(
        [
          "Turno", "Abierto", "Abrió", "Cerrado", "Cerró", "Fondo", "Ventas efectivo", "Ventas tarjeta", "Ventas transferencia", "Total ventas",
          "Propinas", "Entradas", "Salidas", "Debe haber", "Contado", "Diferencia", "Cuentas cobradas", "Descuentos", "Cortesías", "Cancelaciones", "Notas",
        ],
        turnosDe(desdeIso, hastaIso)
          .reverse()
          .map((t) => {
            const r = resumenTurno(t.id, false);
            const metodo = (m: MetodoPago) => $(r.porMetodo.find((x) => x.metodo === m)!.montoCentavos);
            return [
              t.id, fechaHoraLocal(r.turno.abiertoEn), r.turno.abiertoPor, fechaHoraLocal(r.turno.cerradoEn), r.turno.cerradoPor, $(r.turno.fondoCentavos),
              metodo("efectivo"), metodo("tarjeta"), metodo("transferencia"), $(r.ventasCentavos), $(r.propinasCentavos), $(r.entradasCentavos), $(r.salidasCentavos),
              $(r.efectivoEsperadoCentavos), $(r.turno.efectivoContadoCentavos), $(r.diferenciaCentavos), r.cuentasCobradas,
              $(r.descuentos.descuentoCentavos), $(r.descuentos.cortesiaCentavos), $(r.cancelaciones.montoCentavos), r.turno.notas,
            ];
          }),
      );
  }
}
