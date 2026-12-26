#!/usr/bin/env node
// El vigía: contesta por Telegram cómo está la laptop del restaurante y avisa si algo se cae.
// Es un servicio aparte (comandas-vigia), para que conteste aunque Comandas esté caído.
//
//   bash deploy/telegram.sh            lo configura y lo prende (usa `vigia.mjs vincular`)
//   node scripts/vigia.mjs estado      lo mismo que contesta, aquí en la terminal
//
// Nadie entra a la laptop: ella pregunta a Telegram si hay mensajes. Sólo le contesta al chat
// vinculado (TELEGRAM_CHAT), sólo informa (no hay comandos que cambien algo) y nunca manda ventas,
// empleados ni PIN. La clave del bot (TELEGRAM_TOKEN) no se escribe en ningún registro.
// Sin dependencias, para que no lo tumbe una instalación a medias de node_modules.
import "./entorno.mjs";
import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ESTE = fileURLToPath(import.meta.url);
const RAIZ = path.resolve(path.dirname(ESTE), "..");
const ZONA = process.env.RESTAURANTE_TZ || "America/Mexico_City";
const NOMBRE = process.env.RESTAURANTE_NOMBRE || "Comandas";
const PUERTO = process.env.PORT || "3000";
// Las pruebas cambian estos para no hablar con Telegram ni esperar minutos.
const API = process.env.TELEGRAM_API || "https://api.telegram.org";
const CADA = Number(process.env.VIGIA_CADA_MS) || 60_000;
const ESPERA_MENSAJES_S = process.env.TELEGRAM_API ? 1 : 50;
const FALLAS_PARA_AVISAR = 2; // seguidas: reiniciar por una actualización no es una caída

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const leer = (ruta) => {
  try {
    return fs.readFileSync(ruta, "utf8").trim();
  } catch {
    return null;
  }
};
const correr = (cmd, ...args) =>
  new Promise((r) => execFile(cmd, args, { timeout: 5000 }, (_e, salida) => r(String(salida ?? "").trim())));

// ---------- Telegram ----------

class ErrorTelegram extends Error {
  constructor(codigo, texto) {
    super(texto);
    this.codigo = codigo;
  }
}

async function telegram(token, metodo, datos = {}, ms = 15_000) {
  let r;
  try {
    r = await fetch(`${API}/bot${token}/${metodo}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(datos),
      signal: AbortSignal.timeout(ms),
    });
  } catch {
    throw new ErrorTelegram(0, "sin conexión con Telegram"); // sin el error original: podría traer la dirección con la clave
  }
  const j = await r.json().catch(() => null);
  if (!j?.ok) throw new ErrorTelegram(r.status, `Telegram respondió ${r.status}`);
  return j.result;
}

const mensajes = (token, offset) =>
  telegram(token, "getUpdates", { offset, timeout: ESPERA_MENSAJES_S, allowed_updates: ["message"] }, (ESPERA_MENSAJES_S + 15) * 1000);

// ---------- Revisar ----------

async function revisarComandas() {
  try {
    const r = await fetch(`http://127.0.0.1:${PUERTO}/api/salud`, { signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    return r.ok && j.ok ? j : null;
  } catch {
    return null;
  }
}

/** null = esta instalación no usa HTTPS. Entra como un teléfono con el certificado puesto. */
async function revisarHttps() {
  const caddyfile = leer(process.env.COMANDAS_CADDYFILE || "/etc/caddy/Caddyfile") ?? "";
  const sitio = /^https:\/\/([\d.]+):(\d+) \{/m.exec(caddyfile);
  const http = /^http:\/\/([\d.]+):(\d+) \{/m.exec(caddyfile);
  if (!caddyfile.includes("deploy/https.sh") || !sitio || !http) return null;
  const pem = await fetch(`http://${http[1]}:${http[2]}/certificado`, { signal: AbortSignal.timeout(5000) })
    .then((r) => (r.ok ? r.text() : null))
    .catch(() => null);
  if (!pem) return { ok: false, activo: (await correr("systemctl", "is-active", "caddy")) === "active" };
  // Cualquier respuesta sirve: si Comandas está caído, Caddy contesta 502 y él sí está bien.
  const ok = await new Promise((resolve) => {
    const req = https.get({ host: sitio[1], port: Number(sitio[2]), path: "/api/salud", ca: pem, timeout: 5000 }, (r) => {
      r.resume();
      resolve(true);
    });
    req.on("timeout", () => req.destroy(new Error("tardó")));
    req.on("error", () => resolve(false));
  });
  return { ok, activo: true };
}

function energia() {
  const base = process.env.VIGIA_ENERGIA || "/sys/class/power_supply";
  const fuentes = fs.existsSync(base) ? fs.readdirSync(base) : [];
  const dato = (f, k) => leer(path.join(base, f, k));
  const corriente = fuentes.filter((f) => dato(f, "type") === "Mains");
  // scope Device = la pila de un ratón o teclado inalámbrico, no la de la laptop.
  const bateria = fuentes.find((f) => dato(f, "type") === "Battery" && dato(f, "scope") !== "Device");
  return {
    conectada: corriente.length ? corriente.some((f) => dato(f, "online") === "1") : null,
    carga: bateria ? Number(dato(bateria, "capacity")) : null,
  };
}

const hace = (ms) => {
  const min = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  return min < 90 ? `hace ${min} min` : min < 48 * 60 ? `hace ${Math.round(min / 60)} h` : `hace ${Math.round(min / 1440)} días`;
};

function ultimoRespaldo(carpeta) {
  try {
    const fechas = fs
      .readdirSync(carpeta)
      .filter((f) => /^comandas-.*\.db$/.test(f))
      .map((f) => fs.statSync(path.join(carpeta, f)).mtimeMs);
    return fechas.length ? Math.max(...fechas) : null;
  } catch {
    return null;
  }
}

/**
 * Todo lo que se revisa. `ok`: true, false (avisa solo) o "ojo" (se dice en el estado, sin avisar).
 * `clave` identifica la falla para no repetir el aviso. ok null = no se pudo saber.
 */
async function revisar() {
  const [salud, conHttps] = await Promise.all([revisarComandas(), revisarHttps()]);
  const lista = [];
  const poner = (clave, ok, texto, ayuda) => lista.push({ clave, ok, texto, ayuda });

  poner("comandas", !!salud, salud ? "Sistema funcionando" : "El sistema no responde", "En la laptop: sudo systemctl restart comandas");
  if (conHttps) {
    poner(
      "https",
      conHttps.ok,
      conHttps.ok ? "Caddy (HTTPS) funcionando" : conHttps.activo ? "Caddy está prendido, pero no se entra por HTTPS (¿cambió la IP de la laptop?)" : "Caddy (HTTPS) está apagado",
      conHttps.activo ? "En la laptop: npm run revisar" : "En la laptop: sudo systemctl restart caddy",
    );
  }
  for (const [clave, nombre, estado] of [
    ["impresora", salud?.impresoraCaja ? "Impresora de cocina" : "Impresora", salud?.impresora],
    ["impresoraCaja", "Impresora de caja", salud?.impresoraCaja],
  ]) {
    // Con Comandas caído no se sabe cómo están: ni falla ni se compuso.
    if (!salud) poner(clave, null, "");
    else if (estado?.configurada) poner(clave, estado.ok, estado.ok ? `${nombre} sin fallas` : `${nombre} con problema: ${estado.error}`, "¿Está prendida, con papel y en la red?");
  }

  const { conectada, carga } = energia();
  const pila = carga === null ? "" : ` (batería al ${carga}%)`;
  if (conectada !== null) poner("corriente", conectada, conectada ? `Conectada a la corriente${pila}` : `Sin corriente: está usando la batería${pila}`, "¿Se fue la luz o se desconectó el cargador?");

  try {
    const db = process.env.DB_PATH || path.join(RAIZ, "data", "comandas.db");
    const st = fs.statfsSync(path.dirname(db));
    const gb = (st.bavail * st.bsize) / 1e9;
    poner("disco", gb >= 2, gb >= 2 ? `${gb.toFixed(0)} GB libres en el disco` : `Quedan ${gb.toFixed(1)} GB libres en el disco`, "Sin espacio no se guardan ventas ni respaldos.");
    const principal = ultimoRespaldo(process.env.RESPALDO_DIR || path.join(path.dirname(db), "respaldos"));
    poner("respaldo", principal ? true : "ojo", principal ? `Último respaldo ${hace(principal)}` : "Todavía no hay respaldos");
    const copia = process.env.RESPALDO_COPIA?.trim();
    const enCopia = copia ? ultimoRespaldo(copia) : null;
    poner("copia", enCopia ? true : "ojo", enCopia ? `Copia en la USB ${hace(enCopia)}` : copia ? "No encuentro la copia del respaldo (¿está puesta la USB?)" : "Los respaldos sólo están en la laptop: falta la USB");
  } catch {
    poner("disco", null, "");
  }
  const fallida = leer(path.join(RAIZ, "versiones", ".fallida"));
  if (fallida) poner("version", "ojo", `La versión ${fallida} no se pudo instalar; sigue la anterior`);
  return lista;
}

const hora = () => new Date().toLocaleString("es-MX", { timeZone: ZONA, weekday: "short", hour: "2-digit", minute: "2-digit" });
const prendidaDesde = () => Number((leer("/proc/uptime") ?? "0").split(" ")[0]);

function textoEstado(lista) {
  const malos = lista.filter((x) => x.ok === false);
  const lineas = lista.filter((x) => x.ok !== null).map((x) => `${x.ok === true ? "✅" : x.ok === "ojo" ? "⚠️" : "❌"} ${x.texto}${x.ok === false && x.ayuda ? `\n     → ${x.ayuda}` : ""}`);
  const version = (() => {
    try {
      return path.basename(fs.readlinkSync(path.join(RAIZ, "actual")));
    } catch {
      return null;
    }
  })();
  return [
    `${malos.length ? "❌" : "✅"} ${NOMBRE} · ${hora()}`,
    "",
    ...lineas,
    "",
    `Laptop prendida ${hace(Date.now() - prendidaDesde() * 1000)}${version ? ` · versión ${version}` : ""}`,
  ].join("\n");
}

// ---------- Avisos ----------

/**
 * Decide qué avisar. Una falla se avisa a la segunda revisión seguida; que se compuso, luego luego.
 * Lo avisado sólo se anota si el mensaje salió: sin internet, se avisa cuando vuelva.
 */
export function crearAvisos(mandar) {
  const seguidas = new Map();
  const avisadas = new Set();
  return async (lista) => {
    for (const x of lista) if (x.ok !== null) seguidas.set(x.clave, x.ok === false ? (seguidas.get(x.clave) ?? 0) + 1 : 0);
    const nuevas = lista.filter((x) => x.ok === false && !avisadas.has(x.clave) && seguidas.get(x.clave) >= FALLAS_PARA_AVISAR);
    const compuestas = lista.filter((x) => (x.ok === true || x.ok === "ojo") && avisadas.has(x.clave));
    if (!nuevas.length && !compuestas.length) return;
    const texto = [
      `${nuevas.length ? "🚨" : "👍"} ${NOMBRE} · ${hora()}`,
      ...nuevas.map((x) => `❌ ${x.texto}${x.ayuda ? `\n     → ${x.ayuda}` : ""}`),
      ...compuestas.map((x) => `✅ Ya quedó: ${x.texto}`),
    ].join("\n");
    await mandar(texto);
    for (const x of nuevas) avisadas.add(x.clave);
    for (const x of compuestas) avisadas.delete(x.clave);
  };
}

// ---------- Servicio ----------

async function vigilar(token, chat) {
  const mandar = (texto) => telegram(token, "sendMessage", { chat_id: chat, text: texto });
  const yo = fs.statSync(ESTE).mtimeMs;

  // Contesta los mensajes.
  const contestar = async () => {
    let offset = 0;
    let ultimoError = "";
    for (;;) {
      try {
        const nuevos = await mensajes(token, offset);
        if (ultimoError) console.log("Otra vez en contacto con Telegram.");
        ultimoError = "";
        // Sólo el chat vinculado; a los demás no se les contesta nada.
        const mios = nuevos.map((u) => u.message).filter((m) => m && String(m.chat?.id) === String(chat) && m.chat.type === "private");
        if (mios.length) {
          const tarde = Date.now() / 1000 - mios.at(-1).date > 300;
          await mandar(`${tarde ? "Estuve apagada o sin internet y apenas vi tu mensaje. Así estoy ahora:\n\n" : ""}${textoEstado(await revisar())}`);
        }
        // Hasta aquí se dan por leídos: si no se pudo contestar, se reintenta.
        if (nuevos.length) offset = nuevos.at(-1).update_id + 1;
      } catch (e) {
        if (e.message !== ultimoError) console.error(e instanceof ErrorTelegram ? `No se pudo leer o contestar: ${e.message}` : `Falla del vigía: ${e.message}`);
        ultimoError = e.message;
        if (e.codigo === 401 || e.codigo === 404) console.error("La clave del bot ya no sirve. Corre otra vez: bash deploy/telegram.sh");
        await dormir(e.codigo === 401 || e.codigo === 404 ? 10 * 60_000 : Math.min(10_000, CADA));
      }
    }
  };

  const rondas = async () => {
    const avisar = crearAvisos(mandar);
    let presentarse = prendidaDesde() < 600 && !process.env.TELEGRAM_API;
    for (;;) {
      try {
        // Dos fallas seguidas = CADA ms de diferencia. Recién prendida, se le da tiempo a Comandas.
        if (presentarse) {
          await dormir(CADA);
          await mandar(`🔌 Se prendió la laptop.\n\n${textoEstado(await revisar())}`);
          presentarse = false;
        }
        await avisar(await revisar());
      } catch (e) {
        if (!(e instanceof ErrorTelegram)) console.error(`Falla al revisar: ${e.message}`);
      }
      // Servicio de fuera que avisa si la laptop deja de reportarse (opcional).
      const ping = process.env.VIGIA_PING_URL?.trim();
      if (ping) await fetch(ping, { signal: AbortSignal.timeout(10_000) }).catch(() => {});
      // Una actualización cambió este archivo: se sale y systemd lo arranca con el nuevo.
      const ahora = fs.statSync(ESTE, { throwIfNoEntry: false })?.mtimeMs;
      if (ahora && ahora !== yo) {
        console.log("Hay una versión nueva del vigía: reinicio.");
        process.exit(0);
      }
      await dormir(CADA);
    }
  };

  console.log("Vigía andando.");
  await Promise.all([contestar(), rondas()]);
}

// ---------- Vincular (deploy/telegram.sh) ----------

/** Pone o cambia variables en .env.production sin tocar lo demás. */
function guardarEnv(valores) {
  const ruta = path.join(RAIZ, ".env.production");
  const lineas = (leer(ruta) ?? "").split("\n").filter((l) => !Object.keys(valores).some((k) => l.startsWith(`${k}=`)));
  for (const [k, v] of Object.entries(valores)) if (v !== null) lineas.push(`${k}=${v}`);
  fs.writeFileSync(ruta, `${lineas.join("\n")}\n`, { mode: 0o600 });
  fs.chmodSync(ruta, 0o600); // ya trae una clave: que sólo la lea su dueño
}

async function vincular() {
  const token = process.env.TOKEN_NUEVO?.trim() ?? "";
  if (!/^\d+:[\w-]{30,}$/.test(token)) throw new Error("Esa clave no parece de un bot. Es como 123456789:AAE… y la da @BotFather.");
  const bot = await telegram(token, "getMe").catch((e) => {
    throw new Error(e.codigo ? "Telegram no reconoce esa clave. Cópiala completa de @BotFather." : "No hay conexión con Telegram. ¿Hay internet?");
  });
  const codigo = String(randomInt(100_000, 1_000_000));
  console.log(`\nBot encontrado: @${bot.username}\n\nAhora, en tu teléfono:\n  1. Abre  t.me/${bot.username}  y toca INICIAR\n  2. Mándale este número:  ${codigo}\n\nEsperando tu mensaje (5 minutos)…`);
  const hasta = Date.now() + 5 * 60_000;
  let offset = 0;
  let intentos = 0;
  while (Date.now() < hasta) {
    const nuevos = await mensajes(token, offset).catch(async () => (await dormir(3000), []));
    for (const u of nuevos) {
      offset = u.update_id + 1;
      const m = u.message;
      if (m?.chat?.type !== "private") continue;
      if (m.text?.trim() === codigo) {
        await mensajes(token, offset).catch(() => {}); // que el servicio no lo vuelva a leer
        guardarEnv({ TELEGRAM_TOKEN: token, TELEGRAM_CHAT: m.chat.id });
        await telegram(token, "sendMessage", { chat_id: m.chat.id, text: `Listo, quedamos conectados. Escríbeme "estado" cuando quieras saber cómo está ${NOMBRE}. Si algo se cae, yo te aviso.` }).catch(() => {});
        console.log(`\nConectado con ${m.chat.first_name ?? "tu teléfono"}.`);
        return;
      }
      // Alguien adivinando el número: mejor empezar de nuevo.
      if (/^\d+$/.test(m.text?.trim() ?? "") && ++intentos >= 5) throw new Error("Demasiados números equivocados. Vuelve a empezar.");
    }
  }
  throw new Error("No llegó tu mensaje. Vuelve a empezar.");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === ESTE) {
  const orden = process.argv[2];
  try {
    if (orden === "vincular") await vincular();
    else if (orden === "olvidar") guardarEnv({ TELEGRAM_TOKEN: null, TELEGRAM_CHAT: null });
    else if (orden === "estado") console.log(textoEstado(await revisar()));
    else {
      const { TELEGRAM_TOKEN: token, TELEGRAM_CHAT: chat } = process.env;
      if (!token || !chat) throw new Error("Falta conectar el bot: bash deploy/telegram.sh");
      await vigilar(token, chat);
    }
    process.exit(0);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
