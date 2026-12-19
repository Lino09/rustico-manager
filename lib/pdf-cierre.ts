import "server-only";
// El PDF del cierre de un turno: lo que se descarga en el celular de quien hace el corte
// (o después, desde Admin → Reportes). Sin internet: se genera aquí mismo.
import { porPersona, tituloTurno } from "./caja-tipos";
import { fechaLarga, hora, nuevoPdf, numero, pesos, plural, VERDE } from "./pdf-base";
import * as s from "./pdf-secciones";
import type { DatosCierre } from "./reportes";

/** Genera el PDF y lo devuelve completo. */
export function pdfCierre(d: DatosCierre): Promise<Buffer> {
  const r = d.resumen;
  const t = r.turno;
  const { h, terminar } = nuevoPdf(`Cierre ${d.dia}`);

  h.encabezado(
    "Reporte del cierre",
    fechaLarga(d.dia),
    `${tituloTurno(t)} · abrió ${t.abiertoPor} a las ${hora(t.abiertoEn)} · cerró ${t.cerradoPor ?? "—"} a las ${hora(t.cerradoEn!)}`,
  );

  // ---- Cifras ----
  const dif = s.textoDiferencia(r.diferenciaCentavos);
  const P = r.personas;
  h.cifras([
    { titulo: "Ventas", valor: pesos(r.ventasCentavos), detalle: "sin propinas" },
    { titulo: "Propinas", valor: pesos(r.propinasCentavos), detalle: "fondo común" },
    {
      titulo: "Cuentas",
      valor: String(r.cuentasCobradas),
      detalle: d.ticketPromedioCentavos == null ? undefined : `promedio ${pesos(d.ticketPromedioCentavos)}`,
    },
    {
      titulo: "Personas",
      valor: P?.personas ? numero(P.personas) : "—",
      detalle: P?.personas ? `${pesos(porPersona(P)!)} por persona` : "sin dato",
    },
    { titulo: "Caja", valor: dif.texto, color: dif.color ?? VERDE, detalle: "contado contra esperado" },
  ]);

  // ---- Corte ----
  h.seccion("Corte de caja", undefined, 140);
  const efectivo = r.porMetodo.find((m) => m.metodo === "efectivo")!;
  h.fila("Fondo inicial", pesos(t.fondoCentavos));
  h.fila("+ Ventas en efectivo", pesos(efectivo.montoCentavos));
  h.fila("+ Propinas en efectivo", pesos(efectivo.propinaCentavos));
  h.fila("- Propinas pagadas del cajón (fondo común, todos los métodos)", pesos(r.propinasCentavos));
  if (r.entradasCentavos) h.fila("+ Entradas de efectivo", pesos(r.entradasCentavos));
  if (r.salidasCentavos) h.fila("- Salidas de efectivo", pesos(r.salidasCentavos));
  h.raya();
  h.fila("Debía haber en el cajón", pesos(r.efectivoEsperadoCentavos), { fuerte: true });
  h.fila("Se contó", t.efectivoContadoCentavos == null ? "—" : pesos(t.efectivoContadoCentavos), { fuerte: true });
  if (r.diferenciaCentavos != null) {
    const d0 = r.diferenciaCentavos;
    h.fila(d0 === 0 ? "Cuadra" : d0 > 0 ? "Sobra" : "Falta", pesos(Math.abs(d0)), { fuerte: true, color: dif.color });
  }
  if (t.notas) h.aviso(`Notas: ${t.notas}`);

  s.comoPagaron(h, r.porMetodo);

  if (r.movimientos.length) {
    h.seccion("Entradas y salidas de efectivo", "Dinero que se metió o se sacó del cajón durante el turno.");
    h.tabla(
      [
        { titulo: "Hora", ancho: 1 },
        { titulo: "Tipo", ancho: 1.2 },
        { titulo: "Para qué", ancho: 4 },
        { titulo: "Quién", ancho: 2 },
        { titulo: "Monto", ancho: 1.6, derecha: true },
      ],
      r.movimientos.map((m) => [
        hora(m.creadoEn),
        m.tipo === "entrada" ? "Entrada" : "Salida",
        m.deCompra ? `${m.motivo} (compra de inventario)` : m.motivo,
        m.empleado,
        m.tipo === "entrada" ? pesos(m.montoCentavos) : pesos(-m.montoCentavos),
      ]),
      { total: ["Neto", "", "", "", pesos(r.entradasCentavos - r.salidasCentavos)] },
    );
  }

  // ---- Lo que no se cobró ----
  s.descuentos(h, d.descuentos, hora, r.descuentos);
  s.cancelaciones(h, d.cancelaciones, hora);
  s.anulados(h, d.anulados, hora);

  // ---- Lo que se vendió ----
  s.cuentas(h, d.cuentas, hora, `${plural(d.cuentas.length, "cuenta")} cerradas en el turno, en el orden en que se cobraron.`);
  s.porHora(h, d.porHora);
  s.platillos(h, d.platillos);
  s.meseros(h, d.meseros);
  s.inventario(h, d.pocoInventario);

  return terminar(`cierre del ${tituloTurno(t).toLowerCase()}`);
}

export const nombreArchivoCierre = (d: DatosCierre) => `cierre-${d.dia}-turno-${d.resumen.turno.id}.pdf`;
