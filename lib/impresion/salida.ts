import net from "node:net";
import { CharacterSet, BreakLine, PrinterTypes, ThermalPrinter } from "node-thermal-printer";
import type { Renglon } from "../historial-tipos";
import type { Bloque } from "./plantillas";

const ANCHO = Number(process.env.PRINTER_WIDTH) || 48; // 80 mm, fuente A

/** Una impresora térmica por red. `url` vacía = sin impresora: los tickets salen en la consola. */
export type ConfigImpresora = {
  nombre: "cocina" | "caja";
  url: string;
  charset: CharacterSet;
  /** Error de configuración (se muestra en las pantallas como problema de impresora). */
  errorConfig: string | null;
};

function configImpresora(nombre: ConfigImpresora["nombre"], variable: string, url: string, charset: string | undefined): ConfigImpresora {
  return {
    nombre,
    url,
    // PC850 cubre ñ y acentos en la mayoría de las Epson y compatibles. Si salen
    // símbolos raros, probar WPC1252 o PC858_EURO.
    charset: (charset || "PC850_MULTILINGUAL") as CharacterSet,
    errorConfig:
      url && !/^tcp:\/\/[^\s/:]+(:\d{1,5})?\/?$/.test(url) ? `${variable} mal escrita ("${url}"); debe ser como tcp://192.168.1.60:9100` : null,
  };
}

/** La de cocina: comandas y avisos de cambio de mesa (y todo lo demás si no hay de caja). */
export const impresoraCocina = configImpresora("cocina", "PRINTER_URL", process.env.PRINTER_URL?.trim() ?? "", process.env.PRINTER_CHARSET);

/** ¿Es la misma impresora? `tcp://ip`, `tcp://ip:9100` y `tcp://ip:9100/` lo son. */
export function mismaImpresora(a: string, b: string): boolean {
  const clave = (u: string) => {
    try {
      const x = new URL(u);
      return `${x.hostname.toLowerCase()}:${x.port || "9100"}`;
    } catch {
      return u;
    }
  };
  return clave(a) === clave(b);
}

const urlCaja = process.env.PRINTER_CAJA_URL?.trim() ?? "";
/** La de caja (cuentas y cortes), si es otra impresora. null = todo sale por la de cocina. */
export const impresoraCaja: ConfigImpresora | null =
  urlCaja && !mismaImpresora(urlCaja, impresoraCocina.url)
    ? configImpresora("caja", "PRINTER_CAJA_URL", urlCaja, process.env.PRINTER_CAJA_CHARSET || process.env.PRINTER_CHARSET)
    : null;

/** Parte `texto` en renglones de `ancho` caracteres, cortando por palabras. */
export function envolver(texto: string, ancho: number): string[] {
  const renglones: string[] = [];
  for (const parrafo of texto.split("\n")) {
    let actual = "";
    for (const palabra of parrafo.split(/\s+/).filter(Boolean)) {
      let p = palabra;
      while (p.length > ancho) {
        if (actual) {
          renglones.push(actual);
          actual = "";
        }
        renglones.push(p.slice(0, ancho));
        p = p.slice(ancho);
      }
      if (!actual) actual = p;
      else if (actual.length + 1 + p.length <= ancho) actual += " " + p;
      else {
        renglones.push(actual);
        actual = p;
      }
    }
    renglones.push(actual);
  }
  return renglones;
}

/**
 * Renglones de una fila "texto ......... importe": el texto se envuelve en el espacio
 * que deja el importe, que va alineado a la derecha en el primer renglón.
 */
export function fila(izq: string, der: string, ancho: number): string[] {
  const espacio = Math.max(8, ancho - der.length - 1);
  const rs = envolver(izq, espacio);
  rs[0] = rs[0].padEnd(ancho - der.length) + der;
  return rs;
}

// ---------- Renglones como salen en el papel (historial de Admin) ----------

/** Lo mismo que hace `imprimirEnTermica`, renglón por renglón, para dibujar el ticket en pantalla. */
export function renglonesDeTicket(bloques: Bloque[]): Renglon[] {
  const out: Renglon[] = [];
  for (const b of bloques) {
    switch (b.t) {
      case "aviso":
        for (const r of envolver(b.texto, ANCHO / 2)) out.push({ texto: ` ${r} `, grande: true, invertido: true, centrado: true });
        break;
      case "titulo":
        for (const r of envolver(b.texto, ANCHO / 2)) out.push({ texto: r, grande: true, negrita: true, centrado: true });
        break;
      case "texto":
        for (const r of envolver(b.texto, b.grande ? ANCHO / 2 : ANCHO)) out.push({ texto: r, grande: b.grande, negrita: b.negrita, centrado: b.centrado });
        break;
      case "nota":
        for (const r of envolver(b.texto, ANCHO / 2)) out.push({ texto: r, grande: true, negrita: true, invertido: true });
        break;
      case "fila":
        for (const r of fila(b.izq, b.der, b.grande ? ANCHO / 2 : ANCHO)) out.push({ texto: r, grande: b.grande, negrita: b.negrita });
        break;
      case "linea":
        out.push({ texto: "-".repeat(ANCHO) });
        break;
      case "espacio":
        out.push({ texto: "" });
        break;
    }
  }
  return out;
}

// ---------- Consola (sin impresora configurada) ----------

export function imprimirEnConsola(bloques: Bloque[], encabezado: string) {
  const out: string[] = [];
  const centrar = (s: string, w: number) => " ".repeat(Math.max(0, Math.floor((w - s.length) / 2))) + s;
  for (const b of bloques) {
    switch (b.t) {
      case "aviso":
        out.push("█".repeat(ANCHO), centrar(`*** ${b.texto} ***`, ANCHO), "█".repeat(ANCHO));
        break;
      case "titulo":
        out.push(...envolver(b.texto, ANCHO / 2).map((r) => centrar(r.split("").join(" "), ANCHO)));
        break;
      case "texto": {
        const w = b.grande ? ANCHO / 2 : ANCHO;
        for (const r of envolver(b.texto, w)) {
          const s = b.grande ? r.toUpperCase() : r;
          out.push(b.centrado ? centrar(s, ANCHO) : s);
        }
        break;
      }
      case "nota":
        out.push(...envolver(b.texto, ANCHO / 2).map((r) => `▓ ${r.toUpperCase()}`));
        break;
      case "fila":
        out.push(...fila(b.izq, b.der, b.grande ? ANCHO / 2 : ANCHO));
        break;
      case "linea":
        out.push("-".repeat(ANCHO));
        break;
      case "espacio":
        out.push("");
        break;
    }
  }
  console.log(`\n[impresión:consola] ${encabezado}\n┌${"─".repeat(ANCHO + 2)}┐\n${out.map((l) => `│ ${l.padEnd(ANCHO)} │`).join("\n")}\n└${"─".repeat(ANCHO + 2)}┘`);
}

// ---------- Impresora térmica ESC/POS por red ----------

type EstadoPapel = "ok" | "poco" | "sin-papel" | "desconocido";

/**
 * Pregunta al sensor de papel con DLE EOT 4. Lanza si no hay conexión (impresora
 * apagada / fuera de red). Si la impresora no contesta, devuelve 'desconocido'.
 */
function consultarPapel(direccion: string, timeoutMs = 2000): Promise<EstadoPapel> {
  const url = new URL(direccion);
  return new Promise((resolve, reject) => {
    let conectado = false;
    const s = net.connect({ host: url.hostname, port: Number(url.port) || 9100 });
    s.setTimeout(timeoutMs);
    s.on("connect", () => {
      conectado = true;
      s.write(Buffer.from([0x10, 0x04, 0x04]));
    });
    s.on("data", (d) => {
      s.destroy();
      const b = d[0];
      resolve(b & 0x60 ? "sin-papel" : b & 0x0c ? "poco" : "ok");
    });
    s.on("timeout", () => {
      s.destroy();
      if (conectado) resolve("desconocido");
      else reject(new Error("la impresora no contesta (¿apagada o desconectada?)"));
    });
    s.on("error", (e) => {
      s.destroy();
      reject(new Error(`impresora apagada o desconectada (${(e as NodeJS.ErrnoException).code ?? e.message})`));
    });
  });
}

export async function imprimirEnTermica(bloques: Bloque[], impresora: ConfigImpresora) {
  if (impresora.errorConfig) throw new Error(impresora.errorConfig);
  const papel = await consultarPapel(impresora.url);
  if (papel === "sin-papel") throw new Error("impresora sin papel");
  if (papel === "poco") console.warn(`[impresión] a la impresora de ${impresora.nombre} le queda poco papel`);

  const p = new ThermalPrinter({
    type: PrinterTypes.EPSON,
    interface: impresora.url,
    width: ANCHO,
    characterSet: impresora.charset,
    breakLine: BreakLine.NONE, // envolvemos nosotros, sabiendo el tamaño de letra
    options: { timeout: 5000 },
  });

  for (const b of bloques) {
    p.setTextNormal();
    p.alignLeft();
    switch (b.t) {
      case "aviso":
        p.alignCenter();
        p.invert(true);
        p.setTextSize(1, 1);
        for (const r of envolver(b.texto, ANCHO / 2)) p.println(` ${r} `);
        p.invert(false);
        break;
      case "titulo":
        p.alignCenter();
        p.bold(true);
        p.setTextSize(1, 1);
        for (const r of envolver(b.texto, ANCHO / 2)) p.println(r);
        p.bold(false);
        break;
      case "texto":
        if (b.centrado) p.alignCenter();
        if (b.negrita) p.bold(true);
        if (b.grande) p.setTextSize(1, 1);
        for (const r of envolver(b.texto, b.grande ? ANCHO / 2 : ANCHO)) p.println(r);
        p.bold(false);
        break;
      case "nota":
        p.invert(true);
        p.bold(true);
        p.setTextSize(1, 1);
        for (const r of envolver(b.texto, ANCHO / 2)) p.println(r);
        p.invert(false);
        p.bold(false);
        break;
      case "fila":
        if (b.negrita) p.bold(true);
        if (b.grande) p.setTextSize(1, 1);
        for (const r of fila(b.izq, b.der, b.grande ? ANCHO / 2 : ANCHO)) p.println(r);
        p.bold(false);
        break;
      case "linea":
        p.drawLine();
        break;
      case "espacio":
        p.newLine();
        break;
    }
  }
  p.setTextNormal();
  p.newLine();
  p.cut();
  await p.execute();
}
