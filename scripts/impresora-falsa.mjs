#!/usr/bin/env node
// Impresora térmica de mentira, para probar sin la de verdad.
//
//   npm run impresora-falsa              escucha en el puerto 9100 y muestra los tickets en http://localhost:9101
//   npm run impresora-falsa -- 9200      otro puerto (la página queda en el siguiente: 9201)
//
// Entiende lo que le manda la app (ESC/POS de Epson, con la misma tabla de caracteres que
// usa node-thermal-printer) y dibuja cada ticket como saldría en el papel de 80 mm: letra
// grande, negritas, notas en negativo, centrado y el corte. Contesta la pregunta del sensor
// de papel (DLE EOT 4), y desde la página se puede "apagar" o dejar "sin papel" para ver
// cómo reacciona la app: los tickets esperan y salen solos, en orden, cuando vuelve.
//
// Para usarla, arranca la app con PRINTER_URL=tcp://127.0.0.1:9100
// Para probar con dos impresoras (cocina y caja), abre otra en el 9200 y agrega
// PRINTER_CAJA_URL=tcp://127.0.0.1:9200
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const iconv = require("iconv-lite");
const epson = require("node-thermal-printer/lib/types/epson-config.js");

const PUERTO = Number(process.argv[2]) || 9100;
const PUERTO_WEB = PUERTO + 1;
const ANCHO = Number(process.env.PRINTER_WIDTH) || 48;

// ESC t n → nombre de la tabla en iconv, sacado de la misma configuración que usa la app.
const TABLAS = {};
for (const [clave, bytes] of Object.entries(epson)) {
  const nombre = clave.startsWith("CODE_PAGE_") && epson.CODE_PAGES?.[clave.slice(10)];
  if (nombre && Buffer.isBuffer(bytes) && bytes[0] === 0x1b && bytes[1] === 0x74) TABLAS[bytes[2]] ??= nombre;
}
const decodificar = (bytes, tabla) => {
  const nombre = TABLAS[tabla] ?? "CP437";
  return iconv.encodingExists(nombre) ? iconv.decode(bytes, nombre) : bytes.toString("latin1");
};

// ---------- Estado de la impresora ----------

let encendida = true;
/** ok | poco | sin */
let papel = "ok";
let numero = 0;
/** Los tickets impresos, el más reciente al final. */
const tickets = [];
const MAX_TICKETS = 100;

// ---------- ESC/POS → renglones con estilo ----------

/**
 * Convierte un trabajo de impresión en tickets (uno por cada corte de papel).
 * Cada ticket es una lista de renglones: { alinear, trozos: [{ texto, negrita, negativo, ancho, alto, subrayado }] }.
 */
function interpretar(datos) {
  const salida = [];
  let renglones = [];
  let renglon = null;
  let pendientes = [];
  const est = { alinear: 0, negrita: false, negativo: false, ancho: 1, alto: 1, subrayado: false, tabla: 0 };
  const reiniciar = () => Object.assign(est, { alinear: 0, negrita: false, negativo: false, ancho: 1, alto: 1, subrayado: false, tabla: 0 });

  // Junta los bytes de texto seguidos con el mismo estilo y los decodifica de una vez.
  const vaciarTexto = () => {
    if (!pendientes.length) return;
    renglon ??= { alinear: est.alinear, trozos: [] };
    renglon.trozos.push({
      texto: decodificar(Buffer.from(pendientes), est.tabla),
      negrita: est.negrita,
      negativo: est.negativo,
      ancho: est.ancho,
      alto: est.alto,
      subrayado: est.subrayado,
    });
    pendientes = [];
  };
  const cambiar = (f) => {
    vaciarTexto();
    f();
  };
  const finRenglon = () => {
    vaciarTexto();
    renglones.push(renglon ?? { alinear: est.alinear, trozos: [] });
    renglon = null;
  };
  const corte = () => {
    vaciarTexto();
    if (renglon) finRenglon();
    while (renglones.length && !renglones.at(-1).trozos.length) renglones.pop();
    while (renglones.length && !renglones[0].trozos.length) renglones.shift();
    if (renglones.length) salida.push(renglones);
    renglones = [];
  };
  const marca = (texto) => {
    vaciarTexto();
    renglon ??= { alinear: est.alinear, trozos: [] };
    renglon.trozos.push({ texto, negrita: false, negativo: false, ancho: 1, alto: 1, subrayado: false, marca: true });
  };

  let i = 0;
  const b = (k = 0) => datos[i + k] ?? 0;
  while (i < datos.length) {
    const c = datos[i];
    if (c === 0x0a) {
      finRenglon();
      i++;
    } else if (c === 0x1b) {
      const cmd = b(1);
      switch (cmd) {
        case 0x40: cambiar(reiniciar); i += 2; break; // ESC @
        case 0x61: cambiar(() => (est.alinear = b(2) % 48)); i += 3; break; // ESC a n
        case 0x45: case 0x47: cambiar(() => (est.negrita = (b(2) & 1) === 1)); i += 3; break; // ESC E / ESC G
        case 0x2d: cambiar(() => (est.subrayado = (b(2) & 3) > 0)); i += 3; break; // ESC -
        case 0x21: { // ESC ! n
          const n = b(2);
          cambiar(() => Object.assign(est, { negrita: !!(n & 8), alto: n & 0x10 ? 2 : 1, ancho: n & 0x20 ? 2 : 1, subrayado: !!(n & 0x80) }));
          i += 3;
          break;
        }
        case 0x74: cambiar(() => (est.tabla = b(2))); i += 3; break; // ESC t n
        case 0x64: { // ESC d n: avanzar n renglones
          const n = Math.min(b(2), 3);
          for (let k = 0; k < n; k++) finRenglon();
          i += 3;
          break;
        }
        case 0x70: i += 5; break; // ESC p: abrir cajón
        case 0x42: i += 4; break; // ESC B: pitido
        case 0x32: i += 2; break; // ESC 2
        default: i += 3; // ESC x n (fuente, interlineado, etc.)
      }
    } else if (c === 0x1d) {
      const cmd = b(1);
      switch (cmd) {
        case 0x21: { // GS ! n: tamaño (bits 4-7 ancho, 0-3 alto)
          const n = b(2);
          cambiar(() => Object.assign(est, { ancho: ((n >> 4) & 7) + 1, alto: (n & 7) + 1 }));
          i += 3;
          break;
        }
        case 0x42: cambiar(() => (est.negativo = (b(2) & 1) === 1)); i += 3; break; // GS B n
        case 0x56: { // GS V: corte
          const m = b(2);
          corte();
          i += m >= 0x41 ? 4 : 3;
          break;
        }
        case 0x4c: case 0x57: i += 4; break; // GS L / GS W
        case 0x6b: { // GS k: código de barras
          const m = b(2);
          if (m <= 6) {
            let j = i + 3;
            while (j < datos.length && datos[j] !== 0) j++;
            i = j + 1;
          } else i += 4 + b(3);
          marca("[código de barras]");
          break;
        }
        case 0x28: { // GS ( fn pL pH …: QR y otros
          const largo = b(3) + b(4) * 256;
          if (b(2) === 0x6b) marca("[QR]");
          i += 5 + largo;
          break;
        }
        case 0x76: { // GS v 0: imagen
          const largo = (b(4) + b(5) * 256) * (b(6) + b(7) * 256);
          marca("[imagen]");
          i += 8 + largo;
          break;
        }
        default: i += 3;
      }
    } else if (c === 0x10) {
      i += 3; // DLE EOT n (estado)
    } else if (c === 0x1c) {
      i += b(1) === 0x2e || b(1) === 0x26 ? 2 : 3; // FS
    } else if (c === 0x09) {
      pendientes.push(0x20);
      i++;
    } else if (c < 0x20) {
      i++;
    } else {
      pendientes.push(c);
      i++;
    }
  }
  corte(); // lo que quedó sin cortar también se muestra
  return salida;
}

/** El ticket en texto plano, para la terminal. */
function comoTexto(renglones) {
  return renglones
    .map((r) => {
      const t = r.trozos.map((x) => (x.ancho > 1 ? x.texto.toUpperCase().split("").join(" ") : x.texto)).join("");
      const ancho = r.trozos.reduce((s, x) => s + x.texto.length * x.ancho, 0);
      const sangria = r.alinear === 1 ? Math.max(0, Math.floor((ANCHO - ancho) / 2)) : r.alinear === 2 ? Math.max(0, ANCHO - ancho) : 0;
      const negativo = r.trozos.some((x) => x.negativo);
      return `│ ${(" ".repeat(sangria) + t).padEnd(ANCHO)} │${negativo ? " ◀ negativo" : ""}`;
    })
    .join("\n");
}

// ---------- Puerto de la impresora ----------

const ESTADO_PAPEL = { ok: 0x12, poco: 0x1e, sin: 0x72 };

const impresora = net.createServer((s) => {
  const trozos = [];
  s.on("data", (d) => {
    // La app pregunta por el papel en una conexión aparte, mandando sólo DLE EOT 4.
    if (!trozos.length && d.length === 3 && d[0] === 0x10 && d[1] === 0x04) {
      s.end(Buffer.from([ESTADO_PAPEL[papel]]));
      return;
    }
    trozos.push(d);
  });
  s.on("error", () => {});
  s.on("close", () => {
    if (!trozos.length) return;
    const datos = Buffer.concat(trozos);
    if (papel === "sin") {
      console.log(`[impresora falsa] llegaron ${datos.length} bytes pero no hay papel: no sale nada`);
      return;
    }
    for (const renglones of interpretar(datos)) {
      const t = { n: ++numero, hora: new Date().toISOString(), renglones };
      tickets.push(t);
      if (tickets.length > MAX_TICKETS) tickets.shift();
      console.log(`\n[impresora falsa] ticket ${t.n} · ${new Date().toLocaleTimeString("es-MX")}\n┌${"─".repeat(ANCHO + 2)}┐\n${comoTexto(renglones)}\n└${"─".repeat(ANCHO + 2)}┘ ✂`);
    }
  });
});

function prender() {
  return new Promise((resolve, reject) => {
    impresora.once("error", reject);
    impresora.listen(PUERTO, () => {
      impresora.off("error", reject);
      encendida = true;
      resolve();
    });
  });
}
function apagar() {
  encendida = false;
  return new Promise((resolve) => impresora.close(() => resolve()));
}

// ---------- Página para ver los tickets ----------

const PAGINA = /* html */ `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Impresora de prueba</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.4 system-ui, sans-serif; background: #44403c; color: #1c1917; }
  header { position: sticky; top: 0; z-index: 1; background: #1c1917; color: #fafaf9; padding: 10px 14px; display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; }
  header h1 { font-size: 17px; margin: 0; flex: 1 1 auto; }
  .estado { font-weight: 700; }
  .estado.ok { color: #4ade80; } .estado.mal { color: #f87171; } .estado.poco { color: #fbbf24; }
  button { font: inherit; font-weight: 600; border: 0; border-radius: 8px; padding: 7px 12px; background: #e7e5e4; color: #1c1917; cursor: pointer; }
  button.activo { background: #ea580c; color: #fff; }
  main { padding: 18px 12px 40px; display: flex; flex-direction: column; align-items: center; gap: 22px; }
  .vacio { color: #d6d3d1; margin-top: 40px; text-align: center; }
  .ticket { position: relative; background: #fffefb; width: min(100%, calc(${ANCHO}ch + 32px)); padding: 16px 16px 22px; font: 500 14px/1.35 ui-monospace, "Cascadia Mono", Consolas, monospace; box-shadow: 0 6px 18px rgba(0,0,0,.35); }
  .ticket::after { content: ""; position: absolute; left: 0; right: 0; bottom: -8px; height: 8px; background: linear-gradient(-45deg, transparent 6px, #fffefb 0) 0 0/12px 8px, linear-gradient(45deg, transparent 6px, #fffefb 0) 0 0/12px 8px; }
  .meta { font: 12px system-ui, sans-serif; color: #a8a29e; margin: -6px 0 8px; display: flex; justify-content: space-between; }
  .papel { width: ${ANCHO}ch; max-width: 100%; overflow-x: auto; }
  .r { white-space: pre; min-height: 1.35em; }
  .r.c1 { text-align: center; } .r.c2 { text-align: right; }
  .t.n { font-weight: 800; }
  .t.v { background: #1c1917; color: #fffefb; }
  .t.u { text-decoration: underline; }
  .t.m { color: #a8a29e; font-style: italic; }
  .nuevo { animation: sale .5s ease-out; }
  @keyframes sale { from { transform: translateY(-14px); opacity: 0; } }
</style></head><body>
<header>
  <h1>🖨 Impresora de prueba <span class="estado" id="estado"></span></h1>
  <button id="b-power"></button>
  <span>Papel:</span>
  <button data-papel="ok">Hay</button><button data-papel="poco">Queda poco</button><button data-papel="sin">Se acabó</button>
  <button id="b-borrar">Limpiar</button>
</header>
<main id="tickets"><p class="vacio">Esperando tickets…<br>Arranca la app con PRINTER_URL=tcp://127.0.0.1:${PUERTO}</p></main>
<script>
const $ = (s) => document.querySelector(s);
let ultimo = -1, vistos = new Set();
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
function trozo(t) {
  const cls = ["t", t.negrita && "n", t.negativo && "v", t.subrayado && "u", t.marca && "m"].filter(Boolean).join(" ");
  const grande = t.ancho > 1 || t.alto > 1;
  // Doble ancho y doble alto: en letra monoespaciada es exactamente el doble de tamaño.
  const estilo = grande ? ' style="font-size:' + Math.max(t.ancho, t.alto) + 'em;line-height:1.2"' : "";
  return '<span class="' + cls + '"' + estilo + ">" + esc(t.texto) + "</span>";
}
function dibujar(lista) {
  const main = $("#tickets");
  if (!lista.length) { main.innerHTML = '<p class="vacio">Esperando tickets…</p>'; vistos.clear(); return; }
  main.innerHTML = lista.slice().reverse().map((k) =>
    '<article class="ticket' + (vistos.has(k.n) ? "" : " nuevo") + '"><div class="meta"><span>#' + k.n + '</span><span>' +
    new Date(k.hora).toLocaleTimeString("es-MX") + '</span></div><div class="papel">' +
    k.renglones.map((r) => '<div class="r c' + r.alinear + '">' + (r.trozos.map(trozo).join("") || " ") + "</div>").join("") +
    "</div></article>").join("");
  lista.forEach((k) => vistos.add(k.n));
}
function pintarEstado(e) {
  const est = $("#estado");
  est.className = "estado " + (!e.encendida || e.papel === "sin" ? "mal" : e.papel === "poco" ? "poco" : "ok");
  est.textContent = !e.encendida ? "· apagada" : e.papel === "sin" ? "· sin papel" : e.papel === "poco" ? "· queda poco papel" : "· lista";
  $("#b-power").textContent = e.encendida ? "Apagar" : "Prender";
  document.querySelectorAll("[data-papel]").forEach((b) => b.classList.toggle("activo", b.dataset.papel === e.papel));
}
async function cargar() {
  try {
    const e = await (await fetch("estado")).json();
    pintarEstado(e);
    if (e.numero !== ultimo) { ultimo = e.numero; dibujar(e.tickets); }
  } catch {}
}
const mandar = (accion, valor) => fetch("accion", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accion, valor }) }).then(cargar);
$("#b-power").onclick = () => mandar($("#b-power").textContent === "Apagar" ? "apagar" : "prender");
$("#b-borrar").onclick = () => { ultimo = -1; mandar("limpiar"); };
document.querySelectorAll("[data-papel]").forEach((b) => (b.onclick = () => mandar("papel", b.dataset.papel)));
cargar();
setInterval(cargar, 1000);
</script></body></html>`;

const web = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(PAGINA);
  }
  if (req.method === "GET" && req.url === "/estado") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify({ encendida, papel, numero: numero * 1000 + tickets.length, tickets }));
  }
  if (req.method === "POST" && req.url === "/accion") {
    let cuerpo = "";
    for await (const d of req) cuerpo += d;
    try {
      const { accion, valor } = JSON.parse(cuerpo || "{}");
      if (accion === "apagar" && encendida) {
        await apagar();
        console.log("[impresora falsa] apagada");
      } else if (accion === "prender" && !encendida) {
        await prender();
        console.log("[impresora falsa] prendida");
      } else if (accion === "papel" && valor in ESTADO_PAPEL) {
        papel = valor;
        console.log(`[impresora falsa] papel: ${valor}`);
      } else if (accion === "limpiar") tickets.length = 0;
      res.writeHead(204);
    } catch (e) {
      res.writeHead(400);
      res.write(String(e));
    }
    return res.end();
  }
  res.writeHead(404);
  res.end();
});

try {
  await prender();
} catch (e) {
  console.error(`No se pudo abrir el puerto ${PUERTO}: ${e.code === "EADDRINUSE" ? "ya está en uso" : e.message}`);
  process.exit(1);
}
web.listen(PUERTO_WEB, () => {
  console.log(`Impresora de prueba escuchando en el puerto ${PUERTO}.`);
  console.log(`  Tickets en vivo:  http://localhost:${PUERTO_WEB}`);
  console.log(`  En la app:        PRINTER_URL=tcp://127.0.0.1:${PUERTO}`);
});
