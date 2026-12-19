import "server-only";
// El reporte de ventas de un periodo en PDF (Admin → Reportes → Descargar PDF): lo mismo que se
// ve en pantalla, más el detalle de cortes, descuentos, cancelaciones, efectivo y cuentas.
import { HORA_INICIO_DIA, diasEntre, rangoDeDias } from "./fechas";
import {
  type Celda,
  diaYHora,
  fechaCorta,
  hora,
  nombreMes,
  nuevoPdf,
  numero,
  pesos,
  plural,
  ROJO,
  textoPeriodo,
  VERDE,
} from "./pdf-base";
import * as s from "./pdf-secciones";
import { ETIQUETA_TURNO, porPersona, tituloTurno } from "./caja-tipos";
import type { DatosPeriodo } from "./reportes";

/** Más días que esto y las ventas se agrupan por mes. */
const DIAS_POR_DIA = 62;

export function pdfPeriodo(d: DatosPeriodo): Promise<Buffer> {
  const r = d.reporte;
  const unDia = r.desde === r.hasta;
  const cuando: s.Cuando = unDia ? hora : diaYHora;
  const dias = diasEntre(r.desde, r.hasta) + 1;
  const { h, terminar } = nuevoPdf(`Reporte ${r.desde}${unDia ? "" : ` a ${r.hasta}`}`);

  h.encabezado(
    "Reporte de ventas",
    textoPeriodo(r.desde, r.hasta),
    `${unDia ? "Un día" : plural(dias, "día")} del restaurante (cada uno empieza a las ${HORA_INICIO_DIA}:00: lo de la madrugada cuenta para el día anterior). Ventas = lo cobrado, sin propinas.`,
  );

  if (r.enCurso && (r.enCurso.cuentas || r.enCurso.turnoAbierto)) {
    h.aviso(
      `El periodo incluye hoy y el día sigue en curso${r.enCurso.turnoAbierto ? " (la caja sigue abierta)" : ""}: ` +
        (r.enCurso.cuentas
          ? `hay ${plural(r.enCurso.cuentas, "cuenta abierta", "cuentas abiertas")} por ${pesos(r.enCurso.pendienteCentavos)} que todavía no cuentan en las ventas.`
          : "las cifras pueden cambiar."),
    );
  }

  // ---- Cifras ----
  const transcurridos = Math.max(1, diasEntre(r.desde, r.hasta < r.hoy ? r.hasta : r.hoy) + 1);
  const noCobrado = r.descuentos.descuentoCentavos + r.descuentos.cortesiaCentavos;
  const P = r.personas;
  h.cifras([
    { titulo: "Ventas", valor: pesos(r.ventasCentavos), detalle: unDia ? "sin propinas" : `${pesos(Math.round(r.ventasCentavos / transcurridos))} al día` },
    { titulo: "Propinas", valor: pesos(r.propinasCentavos), detalle: "fondo común" },
    { titulo: "Cuentas", valor: numero(r.cuentas), detalle: r.ticketPromedioCentavos == null ? undefined : `promedio ${pesos(r.ticketPromedioCentavos)}` },
    {
      titulo: "Personas",
      valor: P.personas ? numero(P.personas) : "—",
      detalle: P.personas ? `${pesos(porPersona(P)!)} por persona` : "sin dato",
    },
    { titulo: "Descuentos", valor: pesos(noCobrado), detalle: "con cortesías", color: noCobrado ? "#b45309" : VERDE },
  ]);

  s.comoPagaron(h, r.porMetodo);

  // ---- Cortes ----
  if (d.cortes.length) {
    const cerrados = d.cortes.filter((c) => c.cerradoEn);
    const neto = cerrados.reduce((t, c) => t + (c.diferenciaCentavos ?? 0), 0);
    const descuadres = cerrados.filter((c) => c.diferenciaCentavos);
    h.seccion(
      "Cortes de caja",
      `${plural(d.cortes.length, "turno")}${descuadres.length ? ` · ${plural(descuadres.length, "no cuadró", "no cuadraron")}` : cerrados.length ? " · todos cuadraron" : ""}. Esperado = lo que tenía que quedar en el cajón ya pagadas las propinas.`,
    );
    h.tabla(
      [
        { titulo: "Turno", ancho: 3.1 },
        { titulo: "Quién", ancho: 1.7 },
        { titulo: "Ventas", ancho: 1.5, derecha: true },
        { titulo: "Propinas", ancho: 1.3, derecha: true },
        { titulo: "Esperado", ancho: 1.5, derecha: true },
        { titulo: "Contado", ancho: 1.5, derecha: true },
        { titulo: "Caja", ancho: 1.6, derecha: true },
      ],
      d.cortes.map((c) => [
        `#${c.id}${c.nombre ? ` ${ETIQUETA_TURNO[c.nombre]}` : ""} · ${cuando(c.abiertoEn)}${c.cerradoEn ? ` a ${hora(c.cerradoEn)}` : " (abierto)"}`,
        c.cerradoPor && c.cerradoPor !== c.abiertoPor ? `${c.abiertoPor} / ${c.cerradoPor}` : c.abiertoPor,
        pesos(c.ventasCentavos),
        pesos(c.propinasCentavos),
        c.cerradoEn ? pesos(c.esperadoCentavos) : "",
        c.contadoCentavos == null ? "" : pesos(c.contadoCentavos),
        c.cerradoEn ? s.textoDiferencia(c.diferenciaCentavos).texto : "En curso",
      ]),
      {
        total: [
          "Total",
          "",
          pesos(d.cortes.reduce((t, c) => t + c.ventasCentavos, 0)),
          pesos(d.cortes.reduce((t, c) => t + c.propinasCentavos, 0)),
          "",
          "",
          !cerrados.length ? "" : neto === 0 ? "Cuadra" : neto > 0 ? `Sobra ${pesos(neto)}` : `Falta ${pesos(-neto)}`,
        ],
      },
    );
    const conNotas = d.cortes.filter((c) => c.notas);
    for (const c of conNotas) h.nota(`${tituloTurno(c)}: ${c.notas}`, { cursiva: true });
    const { desdeIso, hastaIso } = rangoDeDias(r.desde, r.hasta);
    if (d.cortes.some((c) => c.abiertoEn < desdeIso || (c.cerradoEn ?? "") >= hastaIso))
      h.nota("Un turno que empezó antes del periodo o terminó después aparece completo: sus ventas pueden no sumar igual que las de arriba.");
  }

  // ---- Ventas por día o por mes ----
  if (r.porDia.length) {
    let filas: { etiqueta: string; ventasCentavos: number; cuentas: number }[];
    let titulo: string;
    if (dias > DIAS_POR_DIA) {
      titulo = "Ventas por mes";
      const meses = new Map<string, { etiqueta: string; ventasCentavos: number; cuentas: number }>();
      for (const x of r.porDia) {
        const m = meses.get(x.fecha.slice(0, 7)) ?? { etiqueta: nombreMes(x.fecha.slice(0, 7)), ventasCentavos: 0, cuentas: 0 };
        m.ventasCentavos += x.ventasCentavos;
        m.cuentas += x.cuentas;
        meses.set(x.fecha.slice(0, 7), m);
      }
      filas = [...meses.values()];
    } else {
      titulo = "Ventas por día";
      filas = r.porDia.map((x) => ({ etiqueta: fechaCorta(x.fecha), ventasCentavos: x.ventasCentavos, cuentas: x.cuentas }));
    }
    const mayor = Math.max(...filas.map((f) => f.ventasCentavos));
    const mejor = filas.find((f) => f.ventasCentavos === mayor && mayor > 0);
    h.seccion(titulo, mejor ? `El mejor: ${mejor.etiqueta}, con ${pesos(mejor.ventasCentavos)}.` : undefined);
    h.tabla(
      [
        { titulo: dias > DIAS_POR_DIA ? "Mes" : "Día", ancho: 2 },
        { titulo: "Cuentas", ancho: 1.2, derecha: true },
        { titulo: "Ventas", ancho: 1.8, derecha: true },
        { titulo: "Promedio", ancho: 1.6, derecha: true },
        { titulo: "", ancho: 4 },
      ],
      filas.map((f): Celda[] => [
        f.etiqueta,
        numero(f.cuentas),
        pesos(f.ventasCentavos),
        f.cuentas ? pesos(Math.round(f.ventasCentavos / f.cuentas)) : "",
        { barra: mayor ? f.ventasCentavos / mayor : 0, color: f === mejor ? "#9a3412" : undefined },
      ]),
      { total: ["Total", numero(r.cuentas), pesos(r.ventasCentavos), r.ticketPromedioCentavos == null ? "" : pesos(r.ticketPromedioCentavos), ""] },
    );
  }

  s.porHora(h, r.porHora);
  s.platillos(h, r.platillos);
  s.meseros(h, r.meseros);

  // ---- Lo que no se cobró ----
  if (noCobrado || r.cancelaciones.cantidad || r.anulados.cantidad) {
    h.seccion("Lo que no se cobró", "Resumen; el detalle de cada uno viene enseguida.", 90);
    h.fila("Descuentos", pesos(r.descuentos.descuentoCentavos));
    h.fila("Cortesías", pesos(r.descuentos.cortesiaCentavos));
    h.fila(`Cancelaciones (${plural(r.cancelaciones.cantidad, "cancelación", "cancelaciones")})`, pesos(r.cancelaciones.montoCentavos));
    h.raya();
    h.fila("Total sin cobrar", pesos(noCobrado + r.cancelaciones.montoCentavos), { fuerte: true, color: ROJO });
    if (r.anulados.cantidad) h.fila(`Pagos anulados y corregidos (${numero(r.anulados.cantidad)}, no es dinero perdido)`, pesos(r.anulados.montoCentavos), { tenue: true });
  }
  s.descuentos(h, d.descuentos, cuando, r.descuentos);
  s.cancelaciones(h, d.cancelaciones, cuando);
  s.anulados(h, d.anulados, cuando);

  // ---- Efectivo ----
  if (d.movimientos.length) {
    const entradas = d.movimientos.filter((m) => m.tipo === "entrada").reduce((t, m) => t + m.montoCentavos, 0);
    const salidas = d.movimientos.filter((m) => m.tipo === "salida").reduce((t, m) => t + m.montoCentavos, 0);
    h.seccion("Entradas y salidas de efectivo", `Entraron ${pesos(entradas)} y salieron ${pesos(salidas)} del cajón, aparte de las ventas.`);
    h.tabla(
      [
        { titulo: "Cuándo", ancho: 1.5 },
        { titulo: "Turno", ancho: 0.9 },
        { titulo: "Para qué", ancho: 4.2 },
        { titulo: "Quién", ancho: 2 },
        { titulo: "Monto", ancho: 1.5, derecha: true },
      ],
      d.movimientos.slice(0, s.TOPE_DETALLE).map((m) => [
        cuando(m.creadoEn),
        `#${m.turnoId}`,
        `${m.tipo === "entrada" ? "Entrada" : "Salida"}: ${m.motivo}${m.deCompra ? " (compra de inventario)" : ""}`,
        m.quien,
        pesos(m.tipo === "entrada" ? m.montoCentavos : -m.montoCentavos),
      ]),
      { total: ["Neto", "", "", "", pesos(entradas - salidas)] },
    );
    if (d.movimientos.length > s.TOPE_DETALLE) h.nota(`Aquí van los primeros ${numero(s.TOPE_DETALLE)} de ${numero(d.movimientos.length)}.`, { cursiva: true });
  }

  // ---- Cuentas una por una ----
  if (d.cuentas) s.cuentas(h, d.cuentas, cuando, "Cada cuenta cerrada en el periodo, en el orden en que se cobró.");

  s.inventario(h, r.pocoInventario);

  if (!r.ventasCentavos && !r.cuentas && !r.platillos.length && !d.cortes.length) h.aviso("No hubo ventas en este periodo.");

  return terminar(`reporte ${unDia ? r.desde : `${r.desde} a ${r.hasta}`}`);
}
