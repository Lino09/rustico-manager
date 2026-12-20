import "server-only";
// Secciones que llevan tanto el PDF del cierre como el del periodo.
import { NOMBRE_METODO } from "./caja-tipos";
import {
  cantidadInsumo,
  type Celda,
  type Hoja,
  numero,
  pesos,
  plural,
  porcentaje,
  ROJO,
  VERDE,
} from "./pdf-base";
import type { FilaAnulado, FilaCancelacion, FilaCuenta, FilaDescuento } from "./reportes";
import type { Reporte } from "./reportes-tipos";

/** Los detalles largos se cortan aquí: más renglones ya no se revisan en papel. */
export const TOPE_DETALLE = 300;

/** Para fechas en las tablas: la hora sola en un día, o día y hora en varios. */
export type Cuando = (iso: string) => string;

function recortar<T>(filas: T[]): T[] {
  return filas.length > TOPE_DETALLE ? filas.slice(0, TOPE_DETALLE) : filas;
}
function avisoRecorte(h: Hoja, total: number) {
  if (total > TOPE_DETALLE) h.nota(`Aquí van los primeros ${numero(TOPE_DETALLE)} de ${numero(total)}. Elige menos días para verlos todos.`, { cursiva: true });
}

const suma = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

export function comoPagaron(h: Hoja, porMetodo: Reporte["porMetodo"]) {
  const ventas = suma(porMetodo, (m) => m.montoCentavos);
  h.seccion("Cómo pagaron", "Ventas sin propinas; la propina va aparte.");
  h.tabla(
    [
      { titulo: "Método", ancho: 3 },
      { titulo: "Pagos", ancho: 1.2, derecha: true },
      { titulo: "Ventas", ancho: 2, derecha: true },
      { titulo: "%", ancho: 1, derecha: true },
      { titulo: "", ancho: 2.4 },
      { titulo: "Propinas", ancho: 2, derecha: true },
    ],
    porMetodo.map((m) => [
      NOMBRE_METODO[m.metodo],
      numero(m.pagos),
      pesos(m.montoCentavos),
      porcentaje(m.montoCentavos, ventas),
      { barra: ventas ? m.montoCentavos / ventas : 0 },
      pesos(m.propinaCentavos),
    ]),
    {
      total: ["Total", numero(suma(porMetodo, (m) => m.pagos)), pesos(ventas), ventas ? "100%" : "—", "", pesos(suma(porMetodo, (m) => m.propinaCentavos))],
    },
  );
}

export function descuentos(h: Hoja, filas: FilaDescuento[], cuando: Cuando, resumen: { descuentoCentavos: number; cortesiaCentavos: number; cuentas: number }) {
  if (!filas.length) return;
  h.seccion(
    "Descuentos y cortesías",
    `${plural(resumen.cuentas, "cuenta")} con descuento · descuentos ${pesos(resumen.descuentoCentavos)} · cortesías ${pesos(resumen.cortesiaCentavos)}`,
  );
  const vistas = recortar(filas);
  h.tabla(
    [
      { titulo: "Cuándo", ancho: 1.7 },
      { titulo: "Mesa", ancho: 1.9 },
      { titulo: "Qué", ancho: 2.6 },
      { titulo: "Motivo", ancho: 2.3 },
      { titulo: "Pidió / autorizó", ancho: 2.3 },
      { titulo: "Monto", ancho: 1.5, derecha: true },
    ],
    vistas.map((d) => [cuando(d.creadoEn), d.mesa, `${d.tipo}: ${d.descripcion}`, d.motivo, d.pidio === d.autorizo ? d.pidio : `${d.pidio} / ${d.autorizo}`, pesos(d.montoCentavos)]),
    { total: ["Total", "", "", "", "", pesos(suma(filas, (d) => d.montoCentavos))] },
  );
  avisoRecorte(h, filas.length);
}

export function cancelaciones(h: Hoja, filas: FilaCancelacion[], cuando: Cuando) {
  if (!filas.length) return;
  const piezas = suma(filas, (x) => x.cantidad ?? 0);
  const hechas = filas.filter((x) => x.preparada === 1).length;
  h.seccion(
    "Cancelaciones",
    `${plural(filas.length, "cancelación", "cancelaciones")}${piezas ? ` (${plural(piezas, "pieza")})` : ""}${hechas === 1 ? " · 1 ya se había preparado" : hechas ? ` · ${numero(hechas)} ya se habían preparado` : ""}. No se cobraron.`,
  );
  h.tabla(
    [
      { titulo: "Cuándo", ancho: 1.7 },
      { titulo: "Mesa", ancho: 1.9 },
      { titulo: "Qué", ancho: 2.6 },
      { titulo: "Motivo", ancho: 2.5 },
      { titulo: "Pidió / autorizó", ancho: 2.2 },
      { titulo: "Monto", ancho: 1.4, derecha: true },
    ],
    recortar(filas).map((x) => [
      cuando(x.creadaEn),
      x.cuenta ? `${x.mesa} · ${x.cuenta}` : x.mesa,
      `${x.cantidad ? `${x.cantidad} x ` : ""}${x.que}${x.preparada === 1 ? " (ya hecho)" : ""}`,
      x.motivo,
      x.pidio === x.autorizo ? x.pidio : `${x.pidio} / ${x.autorizo}`,
      pesos(x.montoCentavos),
    ]),
    { total: ["Total", "", "", "", "", pesos(suma(filas, (x) => x.montoCentavos))] },
  );
  avisoRecorte(h, filas.length);
}

export function anulados(h: Hoja, filas: FilaAnulado[], cuando: Cuando) {
  if (!filas.length) return;
  h.seccion("Pagos anulados", "Cobros que se registraron mal y se corrigieron. No cuentan en las ventas.");
  h.tabla(
    [
      { titulo: "Cuándo", ancho: 1.7 },
      { titulo: "Mesa", ancho: 1.9 },
      { titulo: "Método", ancho: 1.6 },
      { titulo: "Motivo", ancho: 3.6 },
      { titulo: "Anuló", ancho: 1.9 },
      { titulo: "Monto", ancho: 1.4, derecha: true },
    ],
    recortar(filas).map((a) => [cuando(a.creadoEn), a.mesa, NOMBRE_METODO[a.metodo], a.motivo ?? "", a.anulo ?? "", pesos(a.montoCentavos)]),
    { total: ["Total", "", "", "", "", pesos(suma(filas, (a) => a.montoCentavos))] },
  );
  avisoRecorte(h, filas.length);
}

export function cuentas(h: Hoja, filas: FilaCuenta[], cuando: Cuando, nota: string) {
  if (!filas.length) return;
  const cortesia = filas.filter((c) => c.aPagarCentavos === 0).length;
  h.seccion(
    "Cuentas cobradas",
    cortesia ? `${nota} ${plural(cortesia, "salió", "salieron")} 100% de cortesía: aparecen aquí, pero no en el número de cuentas.` : nota,
  );
  h.tabla(
    [
      { titulo: "Cerró", ancho: 1.7 },
      { titulo: "Mesa", ancho: 2.6 },
      { titulo: "Mesero", ancho: 2 },
      { titulo: "Consumo", ancho: 1.4, derecha: true },
      { titulo: "Desc.", ancho: 1.2, derecha: true },
      { titulo: "Pagó", ancho: 1.4, derecha: true },
      { titulo: "Cómo", ancho: 1.6 },
      { titulo: "Propina", ancho: 1.2, derecha: true },
    ],
    recortar(filas).map((c) => [
      cuando(c.cerradaEn),
      c.nombre ? `${c.mesa} · ${c.nombre}` : c.mesa,
      c.mesero ?? "",
      pesos(c.totalCentavos),
      c.descuentoCentavos ? pesos(-c.descuentoCentavos) : "",
      pesos(c.aPagarCentavos),
      c.pago,
      c.propinaCentavos ? pesos(c.propinaCentavos) : "",
    ]),
    {
      total: [
        plural(filas.length, "cuenta"),
        "",
        "",
        pesos(suma(filas, (c) => c.totalCentavos)),
        suma(filas, (c) => c.descuentoCentavos) ? pesos(-suma(filas, (c) => c.descuentoCentavos)) : "",
        pesos(suma(filas, (c) => c.aPagarCentavos)),
        "",
        pesos(suma(filas, (c) => c.propinaCentavos)),
      ],
    },
  );
  avisoRecorte(h, filas.length);
}

export function porHora(h: Hoja, filas: Reporte["porHora"]) {
  if (!filas.length) return;
  const mayor = Math.max(...filas.map((f) => f.importeCentavos));
  const pico = filas.find((f) => f.importeCentavos === mayor)!;
  h.seccion("A qué hora se pide", `Rondas y lo pedido por hora (antes de descuentos). La hora más fuerte: ${String(pico.hora).padStart(2, "0")}:00.`);
  h.tabla(
    [
      { titulo: "Hora", ancho: 1.6 },
      { titulo: "Rondas", ancho: 1.2, derecha: true },
      { titulo: "Pedido", ancho: 1.8, derecha: true },
      { titulo: "", ancho: 5.4 },
    ],
    filas.map((f): Celda[] => [
      `${String(f.hora).padStart(2, "0")}:00 - ${String((f.hora + 1) % 24).padStart(2, "0")}:00`,
      numero(f.comandas),
      pesos(f.importeCentavos),
      { barra: mayor ? f.importeCentavos / mayor : 0 },
    ]),
  );
}

export function platillos(h: Hoja, filas: Reporte["platillos"]) {
  if (!filas.length) return;
  const piezas = suma(filas, (p) => p.cantidad);
  const importe = suma(filas, (p) => p.importeCentavos);
  h.seccion("Platillos vendidos", `${plural(piezas, "pieza")} de ${plural(filas.length, "platillo")}, del más pedido al menos. Importe antes de descuentos; sin lo cancelado.`);
  h.tabla(
    [
      { titulo: "#", ancho: 0.6 },
      { titulo: "Platillo", ancho: 4 },
      { titulo: "Categoría", ancho: 2.2 },
      { titulo: "Piezas", ancho: 1.1, derecha: true },
      { titulo: "Importe", ancho: 1.7, derecha: true },
      { titulo: "%", ancho: 0.9, derecha: true },
    ],
    filas.map((p, i) => [String(i + 1), p.incluidos ? `${p.nombre} (${numero(p.incluidos)} incluido${p.incluidos === 1 ? "" : "s"})` : p.nombre, p.categoria ?? "", numero(p.cantidad), pesos(p.importeCentavos), porcentaje(p.importeCentavos, importe)]),
    { total: ["", "Total", "", numero(piezas), pesos(importe), ""] },
  );
}

export function meseros(h: Hoja, filas: Reporte["meseros"]) {
  if (!filas.length) return;
  const mayor = Math.max(...filas.map((m) => m.importeCentavos));
  h.seccion("Por mesero", "Lo que pidió cada quien, antes de descuentos. Las propinas son de todos: no se reparten por mesero.");
  h.tabla(
    [
      { titulo: "Mesero", ancho: 3 },
      { titulo: "Rondas", ancho: 1.1, derecha: true },
      { titulo: "Cuentas", ancho: 1.1, derecha: true },
      { titulo: "Importe", ancho: 1.8, derecha: true },
      { titulo: "", ancho: 3 },
    ],
    filas.map((m): Celda[] => [m.mesero, numero(m.comandas), numero(m.cuentas), pesos(m.importeCentavos), { barra: mayor ? m.importeCentavos / mayor : 0 }]),
  );
}

export function inventario(h: Hoja, filas: Reporte["pocoInventario"]) {
  if (!filas.length) return;
  h.seccion("Se está acabando", "Insumos en o debajo de su mínimo al momento de descargar este reporte.");
  h.tabla(
    [
      { titulo: "Insumo", ancho: 4 },
      { titulo: "Hay", ancho: 2, derecha: true },
      { titulo: "Mínimo", ancho: 2, derecha: true },
    ],
    filas.map((i) => [i.nombre, cantidadInsumo(i.stock, i.unidad), cantidadInsumo(i.minimo, i.unidad)]),
  );
}

/** "Cuadra", "Sobra $x" o "Falta $x", con su color. */
export function textoDiferencia(dif: number | null): { texto: string; color: string | undefined } {
  if (dif == null) return { texto: "—", color: undefined };
  if (dif === 0) return { texto: "Cuadra", color: VERDE };
  return dif > 0 ? { texto: `Sobra ${pesos(dif)}`, color: "#b45309" } : { texto: `Falta ${pesos(-dif)}`, color: ROJO };
}
