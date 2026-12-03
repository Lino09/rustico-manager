import "server-only";
// El PDF del cierre de un turno: lo que se descarga en el celular de quien hace el corte
// (o después, desde Admin → Reportes). Sin internet: se genera aquí mismo.
import PDFDocument from "pdfkit";
import { NOMBRE_METODO } from "./caja-tipos";
import { NOMBRE_RESTAURANTE } from "./cuentas";
import { inicioDelDia, partesLocales, ZONA } from "./fechas";
import type { DatosCierre } from "./reportes";

const TINTA = "#1c1917";
const SUAVE = "#57534e";
const LINEA = "#d6d3d1";
const FONDO = "#f5f5f4";
const NARANJA = "#c2410c";
const VERDE = "#15803d";
const ROJO = "#b91c1c";

const MARGEN = 48;

const pesos = (c: number) => (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hora = (iso: string) => {
  const p = partesLocales(Date.parse(iso));
  return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
};
const fechaLarga = (dia: string) =>
  new Date(inicioDelDia(dia) + 12 * 3_600_000).toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: ZONA,
  });
const cantidadInsumo = (n: number, unidad: string) => {
  const num = Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 1 });
  return unidad === "pieza" ? `${num} ${n === 1 ? "pieza" : "piezas"}` : `${num} ${unidad}`;
};

type Columna = { titulo: string; ancho: number; derecha?: boolean };

/** Ayudas de dibujo sobre pdfkit: secciones, filas de dos columnas y tablas que saltan de página. */
class Hoja {
  readonly doc: PDFKit.PDFDocument;
  readonly ancho: number;

  constructor(doc: PDFKit.PDFDocument) {
    this.doc = doc;
    this.ancho = doc.page.width - MARGEN * 2;
  }

  get y() {
    return this.doc.y;
  }

  /** Salta de página si no caben `alto` puntos más. */
  espacio(alto: number) {
    if (this.doc.y + alto > this.doc.page.height - MARGEN - 24) {
      this.doc.addPage();
      this.doc.y = MARGEN;
    }
  }

  seccion(titulo: string, nota?: string) {
    // Título, nota, encabezado de tabla y al menos una fila: que nunca quede el título solo al pie.
    this.espacio(110);
    this.doc.moveDown(0.9);
    this.doc.font("Helvetica-Bold").fontSize(13).fillColor(TINTA).text(titulo, MARGEN, this.doc.y);
    if (nota) this.doc.font("Helvetica").fontSize(9).fillColor(SUAVE).text(nota, MARGEN, this.doc.y + 1, { width: this.ancho });
    const y = this.doc.y + 4;
    this.doc.moveTo(MARGEN, y).lineTo(MARGEN + this.ancho, y).lineWidth(0.8).strokeColor(TINTA).stroke();
    this.doc.y = y + 6;
  }

  /** Concepto a la izquierda, importe a la derecha. */
  fila(izq: string, der: string, o: { fuerte?: boolean; color?: string; sangria?: number } = {}) {
    this.espacio(18);
    const y = this.doc.y;
    const x = MARGEN + (o.sangria ?? 0);
    const fuente = o.fuerte ? "Helvetica-Bold" : "Helvetica";
    this.doc.font(fuente).fontSize(10.5).fillColor(o.color ?? TINTA);
    this.doc.text(izq, x, y, { width: this.ancho - 130 - (o.sangria ?? 0) });
    const alto = this.doc.y - y;
    this.doc.text(der, MARGEN + this.ancho - 130, y, { width: 130, align: "right" });
    this.doc.y = y + Math.max(alto, this.doc.y - y) + 3;
  }

  raya() {
    const y = this.doc.y;
    this.doc.moveTo(MARGEN, y).lineTo(MARGEN + this.ancho, y).lineWidth(0.5).strokeColor(LINEA).stroke();
    this.doc.y = y + 4;
  }

  /** Tabla con encabezado; las celdas largas se acomodan en varias líneas y el encabezado se repite al saltar de página. */
  tabla(columnas: Columna[], filas: string[][]) {
    const total = columnas.reduce((s, c) => s + c.ancho, 0);
    const anchos = columnas.map((c) => (c.ancho / total) * this.ancho);
    const PAD = 4;
    const encabezado = () => {
      this.espacio(36);
      const y = this.doc.y;
      this.doc.rect(MARGEN, y, this.ancho, 16).fill(FONDO);
      this.doc.font("Helvetica-Bold").fontSize(8.5).fillColor(SUAVE);
      let x = MARGEN;
      columnas.forEach((c, i) => {
        this.doc.text(c.titulo.toUpperCase(), x + PAD, y + 4, { width: anchos[i] - PAD * 2, align: c.derecha ? "right" : "left", lineBreak: false });
        x += anchos[i];
      });
      this.doc.y = y + 19;
    };
    encabezado();
    this.doc.font("Helvetica").fontSize(9.5);
    for (const fila of filas) {
      const alto = Math.max(...fila.map((t, i) => this.doc.heightOfString(t, { width: anchos[i] - PAD * 2 }))) + 5;
      if (this.doc.y + alto > this.doc.page.height - MARGEN - 24) {
        this.doc.addPage();
        this.doc.y = MARGEN;
        encabezado();
        this.doc.font("Helvetica").fontSize(9.5);
      }
      const y = this.doc.y;
      let x = MARGEN;
      fila.forEach((t, i) => {
        this.doc.fillColor(TINTA).text(t, x + PAD, y + 2, { width: anchos[i] - PAD * 2, align: columnas[i].derecha ? "right" : "left" });
        x += anchos[i];
      });
      this.doc.y = y + alto;
      this.doc.moveTo(MARGEN, this.doc.y).lineTo(MARGEN + this.ancho, this.doc.y).lineWidth(0.4).strokeColor(LINEA).stroke();
      this.doc.y += 1;
    }
  }

  /** Recuadros con las cifras principales, en una fila. */
  cifras(items: { titulo: string; valor: string; color?: string }[]) {
    const sep = 8;
    const ancho = (this.ancho - sep * (items.length - 1)) / items.length;
    const y = this.doc.y;
    items.forEach((it, i) => {
      const x = MARGEN + i * (ancho + sep);
      this.doc.roundedRect(x, y, ancho, 54, 6).fill(FONDO);
      this.doc.font("Helvetica").fontSize(8.5).fillColor(SUAVE).text(it.titulo.toUpperCase(), x + 10, y + 9, { width: ancho - 20 });
      this.doc.font("Helvetica-Bold").fontSize(16).fillColor(it.color ?? TINTA).text(it.valor, x + 10, y + 25, { width: ancho - 20 });
    });
    this.doc.y = y + 62;
  }
}

/** Genera el PDF y lo devuelve completo. */
export function pdfCierre(d: DatosCierre): Promise<Buffer> {
  const r = d.resumen;
  const t = r.turno;
  // Sin comprimir: son pocas páginas de texto, y así las pruebas pueden leerlo.
  const doc = new PDFDocument({
    size: "LETTER",
    margin: MARGEN,
    bufferPages: true,
    compress: false,
    info: { Title: `Cierre ${d.dia} · ${NOMBRE_RESTAURANTE}`, Author: NOMBRE_RESTAURANTE },
  });
  const partes: Buffer[] = [];
  doc.on("data", (b: Buffer) => partes.push(b));
  const listo = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(partes)));
    doc.on("error", reject);
  });

  const h = new Hoja(doc);

  // ---- Encabezado ----
  doc.font("Helvetica-Bold").fontSize(20).fillColor(TINTA).text(NOMBRE_RESTAURANTE, MARGEN, MARGEN);
  const dia = fechaLarga(d.dia);
  doc.font("Helvetica-Bold").fontSize(13).fillColor(NARANJA).text(`Reporte del cierre · ${dia.charAt(0).toUpperCase()}${dia.slice(1)}`);
  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor(SUAVE)
    .text(`Turno #${t.id} · abrió ${t.abiertoPor} a las ${hora(t.abiertoEn)} · cerró ${t.cerradoPor ?? "—"} a las ${hora(t.cerradoEn!)}`);
  doc.moveDown(0.8);

  // ---- Cifras ----
  const dif = r.diferenciaCentavos;
  h.cifras([
    { titulo: "Ventas", valor: pesos(r.ventasCentavos) },
    { titulo: "Cuentas", valor: String(r.cuentasCobradas) },
    { titulo: "Ticket promedio", valor: d.ticketPromedioCentavos == null ? "—" : pesos(d.ticketPromedioCentavos) },
    {
      titulo: "Caja",
      valor: dif == null ? "—" : dif === 0 ? "Cuadra" : dif > 0 ? `Sobra ${pesos(dif)}` : `Falta ${pesos(-dif)}`,
      color: dif == null || dif === 0 ? VERDE : dif > 0 ? NARANJA : ROJO,
    },
  ]);

  // ---- Corte ----
  h.seccion("Corte de caja");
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
  if (dif != null) {
    h.fila(dif === 0 ? "Cuadra" : dif > 0 ? "Sobra" : "Falta", pesos(Math.abs(dif)), { fuerte: true, color: dif === 0 ? VERDE : dif > 0 ? NARANJA : ROJO });
  }
  if (t.notas) {
    doc.moveDown(0.3);
    doc.font("Helvetica-Oblique").fontSize(10).fillColor(SUAVE).text(`Notas: ${t.notas}`, MARGEN, doc.y, { width: h.ancho });
  }

  h.seccion("Cómo pagaron");
  h.tabla(
    [
      { titulo: "Método", ancho: 3 },
      { titulo: "Pagos", ancho: 1, derecha: true },
      { titulo: "Ventas", ancho: 2, derecha: true },
      { titulo: "Propinas", ancho: 2, derecha: true },
    ],
    [
      ...r.porMetodo.map((m) => [NOMBRE_METODO[m.metodo], String(m.pagos), pesos(m.montoCentavos), pesos(m.propinaCentavos)]),
      ["Total", String(r.porMetodo.reduce((s, m) => s + m.pagos, 0)), pesos(r.ventasCentavos), pesos(r.propinasCentavos)],
    ],
  );

  if (r.movimientos.length) {
    h.seccion("Entradas y salidas de efectivo");
    h.tabla(
      [
        { titulo: "Hora", ancho: 1 },
        { titulo: "Tipo", ancho: 1.2 },
        { titulo: "Para qué", ancho: 4 },
        { titulo: "Quién", ancho: 2 },
        { titulo: "Monto", ancho: 1.6, derecha: true },
      ],
      r.movimientos.map((m) => [hora(m.creadoEn), m.tipo === "entrada" ? "Entrada" : "Salida", m.motivo, m.empleado, pesos(m.montoCentavos)]),
    );
  }

  // ---- Lo que no se cobró ----
  const desc = r.descuentos;
  if (desc.porMotivo.length) {
    h.seccion("Descuentos y cortesías", `${desc.cuentas} cuenta(s) · descuentos ${pesos(desc.descuentoCentavos)} · cortesías ${pesos(desc.cortesiaCentavos)}`);
    h.tabla(
      [
        { titulo: "Motivo", ancho: 5 },
        { titulo: "Veces", ancho: 1, derecha: true },
        { titulo: "Monto", ancho: 2, derecha: true },
      ],
      desc.porMotivo.map((m) => [m.motivo, String(m.veces), pesos(m.montoCentavos)]),
    );
  }

  if (d.cancelaciones.length) {
    h.seccion("Cancelaciones", `${r.cancelaciones.cantidad} pieza(s) · ${pesos(r.cancelaciones.montoCentavos)}`);
    h.tabla(
      [
        { titulo: "Hora", ancho: 1 },
        { titulo: "Mesa", ancho: 1.8 },
        { titulo: "Qué", ancho: 2.6 },
        { titulo: "Motivo", ancho: 2.6 },
        { titulo: "Pidió / autorizó", ancho: 2.2 },
        { titulo: "Monto", ancho: 1.4, derecha: true },
      ],
      d.cancelaciones.map((x) => [
        hora(x.creadaEn),
        x.cuenta ? `${x.mesa} · ${x.cuenta}` : x.mesa,
        `${x.cantidad ?? ""}${x.cantidad ? " x " : ""}${x.que}${x.preparada === 1 ? " (ya hecho)" : ""}`,
        x.motivo,
        x.pidio === x.autorizo ? x.pidio : `${x.pidio} / ${x.autorizo}`,
        pesos(x.montoCentavos),
      ]),
    );
  }

  if (d.anulados.length) {
    h.seccion("Pagos anulados", "Cobros que se registraron mal y se corrigieron.");
    h.tabla(
      [
        { titulo: "Hora", ancho: 1 },
        { titulo: "Mesa", ancho: 1.8 },
        { titulo: "Método", ancho: 1.6 },
        { titulo: "Motivo", ancho: 3.4 },
        { titulo: "Anuló", ancho: 1.8 },
        { titulo: "Monto", ancho: 1.4, derecha: true },
      ],
      d.anulados.map((a) => [hora(a.creadoEn), a.mesa, NOMBRE_METODO[a.metodo], a.motivo ?? "", a.anulo ?? "", pesos(a.montoCentavos)]),
    );
  }

  // ---- Lo que se vendió ----
  if (d.platillos.length) {
    const piezas = d.platillos.reduce((s, p) => s + p.cantidad, 0);
    const top = d.platillos.slice(0, 20);
    h.seccion(
      "Platillos más pedidos",
      `${piezas} pieza(s) de ${d.platillos.length} platillo(s) distintos${d.platillos.length > top.length ? `; aquí los ${top.length} con más piezas` : ""}. Importe antes de descuentos.`,
    );
    h.tabla(
      [
        { titulo: "#", ancho: 0.6 },
        { titulo: "Platillo", ancho: 5 },
        { titulo: "Piezas", ancho: 1.2, derecha: true },
        { titulo: "Importe", ancho: 2, derecha: true },
      ],
      top.map((p, i) => [String(i + 1), p.nombre, String(p.cantidad), pesos(p.importeCentavos)]),
    );
  }

  if (d.meseros.length) {
    h.seccion("Por mesero", "Lo que pidió cada quien, antes de descuentos.");
    h.tabla(
      [
        { titulo: "Mesero", ancho: 4 },
        { titulo: "Rondas", ancho: 1.2, derecha: true },
        { titulo: "Cuentas", ancho: 1.2, derecha: true },
        { titulo: "Importe", ancho: 2, derecha: true },
      ],
      d.meseros.map((m) => [m.mesero, String(m.comandas), String(m.cuentas), pesos(m.importeCentavos)]),
    );
  }

  if (d.pocoInventario.length) {
    h.seccion("Se está acabando", "Insumos en o debajo de su mínimo al momento de descargar este reporte.");
    h.tabla(
      [
        { titulo: "Insumo", ancho: 4 },
        { titulo: "Hay", ancho: 2, derecha: true },
        { titulo: "Mínimo", ancho: 2, derecha: true },
      ],
      d.pocoInventario.map((i) => [i.nombre, cantidadInsumo(i.stock, i.unidad), cantidadInsumo(i.minimo, i.unidad)]),
    );
  }

  // ---- Pie en cada página ----
  const generado = new Date().toISOString();
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    // El pie va dentro del margen inferior: sin esto pdfkit abriría otra página al escribirlo.
    doc.page.margins.bottom = 0;
    const y = doc.page.height - MARGEN + 8;
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor(SUAVE)
      .text(`${NOMBRE_RESTAURANTE} · turno #${t.id} · generado a las ${hora(generado)} · página ${i - start + 1} de ${count}`, MARGEN, y, {
        width: h.ancho,
        align: "center",
        lineBreak: false,
      });
  }
  doc.end();
  return listo;
}

export const nombreArchivoCierre = (d: DatosCierre) => `cierre-${d.dia}-turno-${d.resumen.turno.id}.pdf`;
