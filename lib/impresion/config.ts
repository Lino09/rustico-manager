import net from "node:net";
import type { CharacterSet } from "node-thermal-printer";
import { impresorasGuardadas } from "../ajustes";

/** Una impresora térmica por red. `url` vacía = sin impresora: los tickets salen en la consola. */
export type ConfigImpresora = {
  nombre: "cocina" | "caja";
  url: string;
  charset: CharacterSet;
  /** Error de configuración (se muestra en las pantallas como problema de impresora). */
  errorConfig: string | null;
};

export function configImpresora(nombre: ConfigImpresora["nombre"], url: string): ConfigImpresora {
  const variable = nombre === "caja" ? "PRINTER_CAJA_URL" : "PRINTER_URL";
  const charset = (nombre === "caja" && process.env.PRINTER_CAJA_CHARSET) || process.env.PRINTER_CHARSET;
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

/**
 * Las impresoras de ahora: lo guardado en Admin → Impresoras y, si nunca se guardó, .env.production.
 * Se lee cada vez (no al cargar el módulo) porque Admin puede cambiarlas con el servicio andando.
 * `cocina`: comandas y avisos de cambio de mesa. `caja`: cuentas y cortes, si es otra impresora;
 * null = todo sale por la de cocina.
 */
export function configImpresoras(): { cocina: ConfigImpresora; caja: ConfigImpresora | null } {
  const guardadas = impresorasGuardadas();
  const cocina = guardadas.cocina ?? process.env.PRINTER_URL?.trim() ?? "";
  const caja = guardadas.caja ?? process.env.PRINTER_CAJA_URL?.trim() ?? "";
  return {
    cocina: configImpresora("cocina", cocina),
    caja: caja && !mismaImpresora(caja, cocina) ? configImpresora("caja", caja) : null,
  };
}

/** Lo que se escribe en Admin ("192.168.1.60", con o sin tcp:// y puerto) → tcp://ip:puerto. null si está mal. */
export function direccionAUrl(texto: string): string | null {
  const m = /^(?:tcp:\/\/)?([a-z0-9][a-z0-9.-]*)(?::(\d{1,5}))?\/?$/i.exec(texto.trim());
  if (!m) return null;
  const puerto = Number(m[2] ?? 9100);
  if (puerto < 1 || puerto > 65535) return null;
  if (/^[\d.]+$/.test(m[1]) && !net.isIPv4(m[1])) return null; // "192.168.1" o "192.168.1.600"
  return `tcp://${m[1]}:${puerto}`;
}

/** tcp://192.168.1.60:9100 → "192.168.1.60" (el puerto sólo si no es el de siempre). */
export const urlADireccion = (url: string) => url.replace(/^tcp:\/\//, "").replace(/\/$/, "").replace(/:9100$/, "");
