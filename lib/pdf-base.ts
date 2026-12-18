import "server-only";
// Lo que comparten los PDF (el cierre de un turno y el reporte de un periodo): colores, formato
// de cantidades y fechas, encabezado, secciones, tablas que saltan de página y el pie.
// Sin internet ni fuentes extra: Helvetica de pdfkit (acentos y ñ sí; flechas y símbolos raros no).
import PDFDocument from "pdfkit";
import { NOMBRE_RESTAURANTE } from "./cuentas";
import { inicioDelDia, partesLocales, ZONA } from "./fechas";

export const TINTA = "#1c1917";
export const SUAVE = "#57534e";
export const TENUE = "#a8a29e";
export const LINEA = "#e7e5e4";
export const FONDO = "#f5f5f4";
export const NARANJA = "#c2410c";
export const NARANJA_CLARO = "#fdba74";
export const CREMA = "#fff7ed";
export const VERDE = "#15803d";
export const ROJO = "#b91c1c";

export const MARGEN = 40;
/** Lo que ocupa el pie al fondo de cada página. */
const PIE = 30;

// ---------- Formato ----------

export const pesos = (c: number) =>
  (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const numero = (n: number) => n.toLocaleString("en-US");

export const porcentaje = (parte: number, total: number) => (total ? `${Math.round((parte / total) * 100)}%` : "—");

export const plural = (n: number, uno: string, varios = `${uno}s`) => `${numero(n)} ${n === 1 ? uno : varios}`;

const dosDigitos = (n: number) => String(n).padStart(2, "0");

/** "21:05" en hora local. */
export const hora = (iso: string) => {
  const p = partesLocales(Date.parse(iso));
  return `${dosDigitos(p.h)}:${dosDigitos(p.min)}`;
};

/** Fecha AAAA-MM-DD a texto (al mediodía UTC: no se corre de día con la zona). */
const deFecha = (f: string, o: Intl.DateTimeFormatOptions) => new Date(`${f}T12:00:00Z`).toLocaleDateString("es-MX", { ...o, timeZone: "UTC" });

const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Viernes, 18 de diciembre de 2026". */
export const fechaLarga = (dia: string) =>
  mayuscula(
    new Date(inicioDelDia(dia) + 12 * 3_600_000).toLocaleDateString("es-MX", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: ZONA,
    }),
  );

/** "vie 18 dic". */
export const fechaCorta = (dia: string) => deFecha(dia, { weekday: "short", day: "numeric", month: "short" }).replaceAll(".", "").replace(",", "");

/** "diciembre 2026". */
export const nombreMes = (mes: string) => mayuscula(deFecha(`${mes}-01`, { month: "long", year: "numeric" }).replace(" de ", " "));

/** "18 dic 21:05" en hora local: para las tablas de un periodo de varios días. */
export const diaYHora = (iso: string) => {
  const p = partesLocales(Date.parse(iso));
  const dia = `${p.y}-${dosDigitos(p.m)}-${dosDigitos(p.d)}`;
  return `${deFecha(dia, { day: "numeric", month: "short" }).replaceAll(".", "")} ${dosDigitos(p.h)}:${dosDigitos(p.min)}`;
};

/** "Del 1 al 7 de diciembre de 2026", o el día completo si es uno solo. */
export function textoPeriodo(desde: string, hasta: string): string {
  if (desde === hasta) return fechaLarga(desde);
  const [yd, md] = desde.split("-");
  const [yh, mh] = hasta.split("-");
  if (yd === yh && md === mh) return `Del ${Number(desde.slice(8))} al ${deFecha(hasta, { day: "numeric", month: "long", year: "numeric" })}`;
  if (yd === yh) return `Del ${deFecha(desde, { day: "numeric", month: "long" })} al ${deFecha(hasta, { day: "numeric", month: "long", year: "numeric" })}`;
  return `Del ${deFecha(desde, { day: "numeric", month: "long", year: "numeric" })} al ${deFecha(hasta, { day: "numeric", month: "long", year: "numeric" })}`;
}

export const cantidadInsumo = (n: number, unidad: string) => {
  const num = Number.isInteger(n) ? numero(n) : n.toLocaleString("en-US", { maximumFractionDigits: 1 });
  return unidad === "pieza" ? `${num} ${n === 1 ? "pieza" : "piezas"}` : `${num} ${unidad}`;
};

// ---------- Dibujo ----------

export type Columna = { titulo: string; ancho: number; derecha?: boolean };
/** Una celda: texto, o una barra (0 a 1) para comparar renglones de un vistazo. */
export type Celda = string | { barra: number; color?: string };

/** Ayudas de dibujo sobre pdfkit: encabezado, secciones, filas, tablas y recuadros. */
export class Hoja {
  readonly doc: PDFKit.PDFDocument;
  readonly ancho: number;

  constructor(doc: PDFKit.PDFDocument) {
    this.doc = doc;
    this.ancho = doc.page.width - MARGEN * 2;
  }

  get libre() {
    return this.doc.page.height - MARGEN - PIE - this.doc.y;
  }

  /** Salta de página si no caben `alto` puntos más. */
  espacio(alto: number) {
    if (alto > this.libre) {
      this.doc.addPage();
      this.doc.y = MARGEN;
    }
  }

  /** Banda oscura con el nombre del restaurante, qué es el documento y de cuándo. */
  encabezado(tipo: string, cuando: string, detalle?: string) {
    const { doc } = this;
    const alto = 92;
    doc.rect(0, 0, doc.page.width, alto).fill(TINTA);
    doc.rect(0, alto, doc.page.width, 4).fill(NARANJA);
    doc.font("Helvetica-Bold").fontSize(9).fillColor(NARANJA_CLARO).text(tipo.toUpperCase(), MARGEN, 24, { characterSpacing: 1.5, lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(22).fillColor("#ffffff").text(NOMBRE_RESTAURANTE, MARGEN, 38, { width: this.ancho, lineBreak: false });
    doc.font("Helvetica").fontSize(11).fillColor("#e7e5e4").text(cuando, MARGEN, 66, { width: this.ancho, lineBreak: false });
    doc.y = alto + 16;
    if (detalle) {
      doc.font("Helvetica").fontSize(9.5).fillColor(SUAVE).text(detalle, MARGEN, doc.y, { width: this.ancho });
      doc.y += 8;
    }
  }

  /** Título de sección con su marca naranja. `minimo`: lo que debe caber debajo para no dejar el título solo. */
  seccion(titulo: string, nota?: string, minimo = 70) {
    const { doc } = this;
    doc.font("Helvetica").fontSize(9);
    const altoNota = nota ? doc.heightOfString(nota, { width: this.ancho }) + 2 : 0;
    this.espacio(24 + altoNota + minimo);
    doc.y += 14;
    const y = doc.y;
    doc.rect(MARGEN, y - 0.5, 4, 12).fill(NARANJA);
    doc.font("Helvetica-Bold").fontSize(13).fillColor(TINTA).text(titulo, MARGEN + 11, y, { width: this.ancho - 11 });
    if (nota) doc.font("Helvetica").fontSize(9).fillColor(SUAVE).text(nota, MARGEN, doc.y + 2, { width: this.ancho });
    doc.y += 6;
  }

  /** Concepto a la izquierda, importe a la derecha. */
  fila(izq: string, der: string, o: { fuerte?: boolean; color?: string; sangria?: number; tenue?: boolean } = {}) {
    const { doc } = this;
    this.espacio(18);
    const y = doc.y;
    const x = MARGEN + (o.sangria ?? 0);
    doc.font(o.fuerte ? "Helvetica-Bold" : "Helvetica").fontSize(o.fuerte ? 11 : 10.5).fillColor(o.color ?? (o.tenue ? SUAVE : TINTA));
    doc.text(izq, x, y, { width: this.ancho - 140 - (o.sangria ?? 0) });
    const alto = doc.y - y;
    doc.text(der, MARGEN + this.ancho - 140, y, { width: 140, align: "right" });
    doc.y = y + Math.max(alto, doc.y - y) + 4;
  }

  raya(color = LINEA, grueso = 0.6) {
    const y = this.doc.y;
    this.doc.moveTo(MARGEN, y).lineTo(MARGEN + this.ancho, y).lineWidth(grueso).strokeColor(color).stroke();
    this.doc.y = y + 5;
  }

  /** Texto suelto en gris (aclaraciones). */
  nota(texto: string, o: { cursiva?: boolean } = {}) {
    this.espacio(16);
    this.doc
      .font(o.cursiva ? "Helvetica-Oblique" : "Helvetica")
      .fontSize(9)
      .fillColor(SUAVE)
      .text(texto, MARGEN, this.doc.y + 2, { width: this.ancho });
    this.doc.y += 2;
  }

  /** Recuadro de aviso: lo que hay que ver aunque se lea de prisa. */
  aviso(texto: string, color = NARANJA) {
    const { doc } = this;
    doc.font("Helvetica").fontSize(9.5);
    const alto = doc.heightOfString(texto, { width: this.ancho - 26 }) + 14;
    this.espacio(alto + 8);
    const y = doc.y + 4;
    doc.roundedRect(MARGEN, y, this.ancho, alto, 4).fill(CREMA);
    doc.rect(MARGEN, y, 4, alto).fill(color);
    doc.fillColor(TINTA).text(texto, MARGEN + 16, y + 7, { width: this.ancho - 26 });
    doc.y = y + alto + 10;
  }

  /**
   * Tabla con encabezado; las celdas largas se acomodan en varias líneas y el encabezado se
   * repite al saltar de página. `total`: un último renglón en negritas.
   */
  tabla(columnas: Columna[], filas: Celda[][], o: { total?: string[] } = {}) {
    const { doc } = this;
    const suma = columnas.reduce((s, c) => s + c.ancho, 0);
    const anchos = columnas.map((c) => (c.ancho / suma) * this.ancho);
    const PAD = 5;
    const encabezado = () => {
      this.espacio(40);
      const y = doc.y;
      doc.rect(MARGEN, y, this.ancho, 17).fill(FONDO);
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor(SUAVE);
      let x = MARGEN;
      columnas.forEach((c, i) => {
        doc.text(c.titulo.toUpperCase(), x + PAD, y + 5, { width: anchos[i] - PAD * 2, align: c.derecha ? "right" : "left", lineBreak: false, characterSpacing: 0.4 });
        x += anchos[i];
      });
      doc.y = y + 17;
    };
    /** `extra`: lo que debe caber después en la misma página (el total no se queda solo). */
    const renglon = (fila: Celda[], fuerte: boolean, extra = 0) => {
      doc.font(fuerte ? "Helvetica-Bold" : "Helvetica").fontSize(9.5);
      const alto =
        Math.max(12, ...fila.map((t, i) => (typeof t === "string" ? doc.heightOfString(t || " ", { width: anchos[i] - PAD * 2 }) : 10))) + 8;
      if (alto + extra > this.libre) {
        doc.addPage();
        doc.y = MARGEN;
        encabezado();
        doc.font(fuerte ? "Helvetica-Bold" : "Helvetica").fontSize(9.5);
      }
      const y = doc.y;
      if (fuerte) {
        doc.rect(MARGEN, y, this.ancho, alto).fill(FONDO);
        doc.moveTo(MARGEN, y).lineTo(MARGEN + this.ancho, y).lineWidth(0.8).strokeColor(TINTA).stroke();
        doc.font("Helvetica-Bold").fontSize(9.5);
      }
      let x = MARGEN;
      fila.forEach((t, i) => {
        if (typeof t === "string") {
          doc.fillColor(TINTA).text(t, x + PAD, y + 4, { width: anchos[i] - PAD * 2, align: columnas[i].derecha ? "right" : "left" });
        } else {
          const w = anchos[i] - PAD * 2;
          doc.rect(x + PAD, y + 4, w, 9).fill(FONDO);
          if (t.barra > 0) doc.rect(x + PAD, y + 4, Math.max(1.5, w * Math.min(1, t.barra)), 9).fill(t.color ?? NARANJA);
        }
        x += anchos[i];
      });
      doc.y = y + alto;
      if (!fuerte) doc.moveTo(MARGEN, doc.y).lineTo(MARGEN + this.ancho, doc.y).lineWidth(0.5).strokeColor(LINEA).stroke();
    };
    encabezado();
    filas.forEach((fila, i) => renglon(fila, false, o.total && i === filas.length - 1 ? 22 : 0));
    if (o.total) renglon(o.total, true);
    doc.y += 2;
  }

  /** Recuadros con las cifras principales, en una fila. */
  cifras(items: { titulo: string; valor: string; detalle?: string; color?: string }[]) {
    const { doc } = this;
    const sep = 8;
    const ancho = (this.ancho - sep * (items.length - 1)) / items.length;
    const alto = items.some((i) => i.detalle) ? 66 : 54;
    this.espacio(alto + 10);
    const y = doc.y;
    items.forEach((it, i) => {
      const x = MARGEN + i * (ancho + sep);
      doc.roundedRect(x, y, ancho, alto, 6).fill(FONDO);
      doc.rect(x, y + 8, 3, alto - 16).fill(it.color ?? NARANJA);
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor(SUAVE).text(it.titulo.toUpperCase(), x + 12, y + 10, { width: ancho - 20, characterSpacing: 0.4, lineBreak: false });
      // Que la cifra quepa en una línea: si no, baja la letra.
      let tam = 17;
      doc.font("Helvetica-Bold");
      while (tam > 10 && doc.fontSize(tam).widthOfString(it.valor) > ancho - 22) tam -= 1;
      doc.fillColor(it.color ?? TINTA).text(it.valor, x + 12, y + 24 + (17 - tam) / 2, { width: ancho - 20, lineBreak: false });
      if (it.detalle) doc.font("Helvetica").fontSize(8).fillColor(SUAVE).text(it.detalle, x + 12, y + 46, { width: ancho - 20, lineBreak: false });
    });
    doc.y = y + alto + 6;
  }
}

/** Un documento nuevo; `terminar(pie)` escribe el pie en cada página y entrega el PDF completo. */
export function nuevoPdf(titulo: string) {
  // Sin comprimir: son pocas páginas de texto, y así las pruebas pueden leerlo.
  const doc = new PDFDocument({
    size: "LETTER",
    margin: MARGEN,
    bufferPages: true,
    compress: false,
    info: { Title: `${titulo} · ${NOMBRE_RESTAURANTE}`, Author: NOMBRE_RESTAURANTE },
  });
  const partes: Buffer[] = [];
  doc.on("data", (b: Buffer) => partes.push(b));
  const listo = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(partes)));
    doc.on("error", reject);
  });
  const h = new Hoja(doc);

  function terminar(pie: string): Promise<Buffer> {
    const generado = new Date().toISOString();
    const p = partesLocales(Date.parse(generado));
    const cuando = `${p.d}/${dosDigitos(p.m)}/${p.y} ${hora(generado)}`;
    const { start, count } = doc.bufferedPageRange();
    for (let i = start; i < start + count; i++) {
      doc.switchToPage(i);
      // El pie va dentro del margen inferior: sin esto pdfkit abriría otra página al escribirlo.
      doc.page.margins.bottom = 0;
      const y = doc.page.height - MARGEN - 8;
      doc.moveTo(MARGEN, y).lineTo(MARGEN + h.ancho, y).lineWidth(0.5).strokeColor(LINEA).stroke();
      doc.font("Helvetica").fontSize(7.5).fillColor(TENUE);
      doc.text(`${NOMBRE_RESTAURANTE} · ${pie} · generado el ${cuando}`, MARGEN, y + 7, { width: h.ancho - 80, lineBreak: false });
      doc.text(`Página ${i - start + 1} de ${count}`, MARGEN + h.ancho - 80, y + 7, { width: 80, align: "right", lineBreak: false });
    }
    doc.end();
    return listo;
  }

  return { doc, h, terminar };
}
