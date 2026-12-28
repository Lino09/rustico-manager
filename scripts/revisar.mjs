#!/usr/bin/env node
// Revisa que el servidor del restaurante esté listo para el servicio.
//
//   npm run revisar
//
// Se corre en la máquina del local (la que tiene el servicio comandas). Lee .env.production
// igual que el servicio. No cambia nada: sólo dice qué está bien (✔), qué conviene revisar (⚠)
// y qué hay que arreglar antes de abrir (✖).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import Database from "better-sqlite3";
import { carpetasRespaldo, listarRespaldos, rutaDb } from "../lib/db/respaldo.mjs";

const raiz = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

// .env.production manda, como en el servicio (lo ya definido en el entorno, también).
const archivoEnv = path.join(raiz, ".env.production");
if (fs.existsSync(archivoEnv)) {
  for (const linea of fs.readFileSync(archivoEnv, "utf8").split("\n")) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(linea);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

let malos = 0;
let dudosos = 0;
const bien = (t) => console.log(`  ✔ ${t}`);
const ojo = (t, como) => {
  dudosos++;
  console.log(`  ⚠ ${t}${como ? `\n      → ${como}` : ""}`);
};
const mal = (t, como) => {
  malos++;
  console.log(`  ✖ ${t}${como ? `\n      → ${como}` : ""}`);
};
const sh = (cmd, ...args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch (e) {
    return (e.stdout ?? "").toString().trim() || null;
  }
};
const hayLinux = process.platform === "linux" && sh("systemctl", "--version") !== null;

// ---------- El servicio ----------
console.log("\nServicio");
const puerto = process.env.PORT || "3000";
const salud = await fetch(`http://127.0.0.1:${puerto}/api/salud`, { signal: AbortSignal.timeout(3000) })
  .then((r) => r.json())
  .catch(() => null);
if (salud?.ok) bien(`Comandas responde en el puerto ${puerto}`);
else mal(`Comandas no responde en el puerto ${puerto}`, "sudo systemctl status comandas   y   journalctl -u comandas -n 50");
if (hayLinux) {
  if (sh("systemctl", "is-enabled", "comandas") === "enabled") bien("Arranca solo al prender la máquina");
  else mal("No arranca solo al prender la máquina", "bash deploy/instalar.sh");
  if (sh("systemctl", "is-active", "comandas-respaldo.timer") === "active") bien("Los respaldos de cada hora están programados");
  else mal("Los respaldos de cada hora no están programados", "sudo systemctl enable --now comandas-respaldo.timer");
  if (sh("systemctl", "is-active", "comandas-actualizar.timer") === "active") bien("Las versiones nuevas se instalan solas cuando el local está quieto");
  else ojo("Las versiones nuevas no se instalan solas", "bash deploy/instalar.sh (o, si se apagaron a propósito, nada)");
  if (fs.existsSync("/etc/sudoers.d/comandas")) bien("La actualización sola puede reiniciar el servicio");
  else if (sh("systemctl", "is-active", "comandas-actualizar.timer") === "active")
    mal("La actualización sola no puede reiniciar el servicio (falta el permiso)", "bash deploy/instalar.sh");
}
const fallida = (() => {
  try {
    return fs.readFileSync(path.join(raiz, "versiones", ".fallida"), "utf8").trim();
  } catch {
    return "";
  }
})();
if (fallida) ojo(`La versión ${fallida} no se pudo instalar; sigue la anterior`, "journalctl -u comandas-actualizar -n 50   (o a mano: bash deploy/actualizar.sh)");

const ramaPropia = sh("git", "-C", raiz, "rev-parse", "--abbrev-ref", "@{u}")?.replace(/^[^/]+\//, "");
if (!process.env.ACTUALIZAR_RAMA && ramaPropia && ramaPropia !== "main") ojo(`Sigue la rama "${ramaPropia}", no main: no recibe las versiones nuevas`, "git switch main   y luego: bash deploy/actualizar.sh");

// ---------- Que no se duerma ----------
if (hayLinux) {
  console.log("\nQue la máquina no se duerma");
  const enmascarados = ["sleep.target", "suspend.target", "hibernate.target"].filter((t) => sh("systemctl", "is-enabled", t) === "masked");
  if (enmascarados.length === 3) bien("La suspensión está bloqueada");
  else mal("La máquina se puede suspender sola", "bash deploy/instalar.sh (bloquea la suspensión)");
  if (fs.existsSync("/etc/systemd/logind.conf.d/comandas.conf")) bien("Cerrar la tapa no la duerme (desde el último arranque)");
  else mal("Cerrar la tapa puede dormirla", "bash deploy/instalar.sh y reiniciar la máquina una vez");

  const fuentes = fs.existsSync("/sys/class/power_supply") ? fs.readdirSync("/sys/class/power_supply") : [];
  const leer = (f, k) => {
    try {
      return fs.readFileSync(`/sys/class/power_supply/${f}/${k}`, "utf8").trim();
    } catch {
      return null;
    }
  };
  const corriente = fuentes.filter((f) => leer(f, "type") === "Mains");
  const baterias = fuentes.filter((f) => leer(f, "type") === "Battery");
  if (corriente.length && corriente.some((f) => leer(f, "online") === "1")) bien("Conectada a la corriente");
  else if (corriente.length) mal("Está usando la batería: no está conectada a la corriente", "conecta el cargador; la batería es para los apagones");
  for (const b of baterias) {
    const carga = Number(leer(b, "capacity"));
    const lleno = Number(leer(b, "energy_full") ?? leer(b, "charge_full"));
    const deFabrica = Number(leer(b, "energy_full_design") ?? leer(b, "charge_full_design"));
    const salud = lleno && deFabrica ? Math.round((lleno / deFabrica) * 100) : null;
    const texto = `Batería al ${carga}%${salud ? ` (aguanta ${salud}% de lo que aguantaba nueva)` : ""}`;
    if (salud !== null && salud < 50) ojo(texto, "con un apagón largo puede no alcanzar: conviene un no-break");
    else bien(texto);
  }
}

// ---------- Impresoras ----------
/** Pregunta al sensor de papel (DLE EOT 4), como la app antes de cada ticket. */
const preguntarPapel = (url) =>
  new Promise((resolve) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return resolve({ error: "dirección mal escrita" });
    }
    const s = net.connect({ host: u.hostname, port: Number(u.port) || 9100 });
    let conectado = false;
    s.setTimeout(3000);
    s.on("connect", () => {
      conectado = true;
      s.write(Buffer.from([0x10, 0x04, 0x04]));
    });
    s.on("data", (d) => {
      s.destroy();
      resolve({ estado: d[0] & 0x60 ? "sin" : d[0] & 0x0c ? "poco" : "ok" });
    });
    s.on("timeout", () => {
      s.destroy();
      resolve(conectado ? { estado: "?" } : { error: "no contesta" });
    });
    s.on("error", (e) => {
      s.destroy();
      resolve({ error: e.code ?? e.message });
    });
  });

async function revisarImpresora(nombre, variable, url, estadoApp) {
  const papel = await preguntarPapel(url);
  if (papel.error) mal(`La impresora de ${nombre} (${url}) no responde: ${papel.error}`, `¿está prendida, con su cable de red y con la IP que dice ${variable}? Si cambió, corrígela en Admin → Impresoras`);
  else if (papel.estado === "sin") mal(`La impresora de ${nombre} no tiene papel`);
  else if (papel.estado === "poco") ojo(`A la impresora de ${nombre} le queda poco papel`, "ten un rollo a la mano");
  else if (papel.estado === "?") ojo(`La impresora de ${nombre} responde pero no dice si tiene papel`);
  else bien(`La impresora de ${nombre} responde y tiene papel (${url})`);
  if (estadoApp && !estadoApp.ok) ojo(`La app reporta un problema con la impresora de ${nombre}: ${estadoApp.error}`);
}

console.log("\nImpresoras");
// Lo guardado en Admin → Impresoras manda sobre .env.production, igual que en la app.
const deAdmin = (() => {
  try {
    const base = new Database(rutaDb(), { readonly: true, fileMustExist: true });
    try {
      return Object.fromEntries(base.prepare(`SELECT clave, valor FROM ajustes WHERE clave LIKE 'impresora.%'`).all().map((f) => [f.clave, f.valor]));
    } finally {
      base.close();
    }
  } catch {
    return {}; // sin base todavía: lo dice la sección de respaldos
  }
})();
const enAdmin = deAdmin["impresora.cocina"] !== undefined;
const urlImpresora = deAdmin["impresora.cocina"] ?? process.env.PRINTER_URL?.trim();
const urlCaja = deAdmin["impresora.caja"] ?? process.env.PRINTER_CAJA_URL?.trim();
// Igual que la app: tcp://ip, tcp://ip:9100 y tcp://ip:9100/ son la misma impresora.
const clave = (u) => {
  try {
    const x = new URL(u);
    return `${x.hostname.toLowerCase()}:${x.port || "9100"}`;
  } catch {
    return u;
  }
};
const hayCaja = urlCaja && (!urlImpresora || clave(urlCaja) !== clave(urlImpresora));
if (!urlImpresora) {
  mal("No hay impresora configurada: las comandas sólo salen en la pantalla de cocina", "pon su IP en Admin → Impresoras");
} else {
  await revisarImpresora(hayCaja ? "cocina" : "cocina (y caja)", enAdmin ? "Admin → Impresoras" : "PRINTER_URL", urlImpresora, salud?.impresora);
}
if (hayCaja) await revisarImpresora("caja", enAdmin ? "Admin → Impresoras" : "PRINTER_CAJA_URL", urlCaja, salud?.impresoraCaja);
else if (urlImpresora) bien("Cuentas y cortes salen por la misma impresora (para una aparte en caja: Admin → Impresoras)");

// ---------- Respaldos ----------
console.log("\nRespaldos");
const { principal, copia } = carpetasRespaldo();
const ultimo = (carpeta) => listarRespaldos(carpeta).sort((a, b) => b.mtime - a.mtime)[0];
const hace = (ms) => {
  const min = Math.round((Date.now() - ms) / 60_000);
  return min < 90 ? `hace ${min} min` : min < 48 * 60 ? `hace ${Math.round(min / 60)} h` : `hace ${Math.round(min / 1440)} días`;
};
const enPrincipal = fs.existsSync(principal) ? ultimo(principal) : null;
if (!enPrincipal) ojo("Todavía no hay respaldos", "se hacen solos cada hora si hubo cambios, o ahora con: npm run respaldo");
else if (Date.now() - enPrincipal.mtime > 26 * 3_600_000) ojo(`El último respaldo es de ${hace(enPrincipal.mtime)}`, "si hubo ventas desde entonces, revisa: journalctl -u comandas-respaldo -n 20");
else bien(`Último respaldo ${hace(enPrincipal.mtime)} (${enPrincipal.nombre})`);

if (!copia) {
  mal("Los respaldos sólo están en el disco de esta máquina", "conecta una memoria USB fija y pon su carpeta en RESPALDO_COPIA (.env.production)");
} else if (!fs.existsSync(copia)) {
  mal(`La copia fuera de la máquina no está: ${copia}`, "¿está conectada la memoria USB?");
} else {
  try {
    fs.accessSync(copia, fs.constants.W_OK);
    const enCopia = ultimo(copia);
    if (enCopia) bien(`Copia en ${copia}, la última ${hace(enCopia.mtime)}`);
    else ojo(`La carpeta de la copia existe pero está vacía: ${copia}`, "se llena con el siguiente respaldo (o ahora: npm run respaldo)");
  } catch {
    mal(`No se puede escribir en la copia: ${copia}`, "revisa los permisos de la memoria USB");
  }
}

// ---------- HTTPS (deploy/https.sh) ----------
console.log("\nHTTPS");
const caddyfile = (() => {
  try {
    return fs.readFileSync(process.env.COMANDAS_CADDYFILE || "/etc/caddy/Caddyfile", "utf8");
  } catch {
    return "";
  }
})();
const sitioHttps = /^https:\/\/([\d.]+):(\d+) \{/m.exec(caddyfile);
const sitioHttp = /^http:\/\/([\d.]+):(\d+) \{/m.exec(caddyfile);
if (!caddyfile.includes("deploy/https.sh") || !sitioHttps || !sitioHttp) {
  ojo(
    "Sin HTTPS: las apps instaladas abren con la barra de Chrome y el PIN viaja sin cifrar por la WiFi",
    "con el local cerrado: bash deploy/https.sh (README → HTTPS)",
  );
} else {
  const [, ip, puertoHttps] = sitioHttps;
  const misIps = (sh("hostname", "-I") ?? "").split(/\s+/);
  if (!process.env.COMANDAS_IP_LIBRE && !misIps.includes(ip)) {
    mal(
      `La IP de la máquina cambió: el certificado es para ${ip} y ahora tiene ${misIps.filter(Boolean).join(", ") || "ninguna"}`,
      `reserva ${ip} para esta máquina en el router (README), o corre otra vez: bash deploy/https.sh`,
    );
  } else {
    const pem = await fetch(`http://${ip}:${sitioHttp[2]}/certificado`, { signal: AbortSignal.timeout(3000) })
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
    // Como un teléfono con el certificado instalado: si confía, el candado sale bien.
    const entra = (ca) =>
      new Promise((resolve) => {
        const req = https.get({ host: ip, port: Number(puertoHttps), path: "/api/salud", ca, timeout: 3000 }, (r) => {
          r.resume();
          resolve(r.statusCode === 200 ? null : `respondió ${r.statusCode}`);
        });
        req.on("timeout", () => req.destroy(new Error("no respondió en 3 s")));
        req.on("error", (e) => resolve(e.message));
      });
    const problema = pem?.includes("BEGIN CERTIFICATE") ? await entra(pem) : "no se pudo bajar el certificado";
    const url = `https://${ip}${puertoHttps === "443" ? "" : `:${puertoHttps}`}`;
    const caddyApagado = hayLinux && sh("systemctl", "is-active", "caddy") !== "active";
    if (problema && caddyApagado) mal("Caddy no está corriendo: nadie puede entrar por https", "sudo systemctl restart caddy   (para volver a http: bash deploy/https.sh quitar)");
    else if (problema) mal(`No se entra por ${url}: ${problema}`, "journalctl -u caddy -n 50   (para volver a http: bash deploy/https.sh quitar)");
    else bien(`Se entra por ${url} con su certificado (cada teléfono lo baja de http://${ip}/certificado)`);
  }
  if (process.env.HOST !== "127.0.0.1") bien(`http://${ip}:${puerto} sigue abierto (sin cifrar) para los aparatos sin certificado`);
}

// ---------- Bot de Telegram (deploy/telegram.sh, opcional) ----------
if (process.env.TELEGRAM_TOKEN && process.env.TELEGRAM_CHAT) {
  console.log("\nBot de Telegram");
  if (hayLinux && sh("systemctl", "is-active", "comandas-vigia") !== "active") mal("El bot está apagado: no contesta ni avisa", "sudo systemctl restart comandas-vigia");
  else if (hayLinux && sh("systemctl", "is-enabled", "comandas-vigia") !== "enabled") mal("El bot no arranca solo al prender la máquina", "sudo systemctl enable comandas-vigia");
  else {
    const codigo = await fetch(`${process.env.TELEGRAM_API || "https://api.telegram.org"}/bot${process.env.TELEGRAM_TOKEN}/getMe`, { signal: AbortSignal.timeout(5000) })
      .then((r) => r.status)
      .catch(() => 0);
    if (codigo === 200) bien("El bot contesta y avisa si algo se cae");
    else if (codigo === 401 || codigo === 404) mal("Telegram ya no reconoce la clave del bot", "bash deploy/telegram.sh");
    else ojo("No hay conexión con Telegram: el bot contesta cuando vuelva el internet");
  }
}

// ---------- Disco y reloj ----------
console.log("\nDisco y reloj");
try {
  const st = fs.statfsSync(path.dirname(rutaDb()));
  const libresGb = (st.bavail * st.bsize) / 1e9;
  if (libresGb < 2) mal(`Quedan ${libresGb.toFixed(1)} GB libres en el disco`, "libera espacio: sin espacio no se guardan ventas ni respaldos");
  else if (libresGb < 10) ojo(`Quedan ${libresGb.toFixed(1)} GB libres en el disco`);
  else bien(`${libresGb.toFixed(0)} GB libres en el disco`);
} catch {
  ojo("No pude revisar el espacio en disco");
}
if (hayLinux) {
  const sincronizado = sh("timedatectl", "show", "-p", "NTPSynchronized", "--value");
  const hora = new Date().toLocaleString("es-MX", { timeZone: process.env.RESTAURANTE_TZ || "America/Mexico_City" });
  if (sincronizado === "yes") bien(`La hora está sincronizada (${hora})`);
  else ojo(`La hora no se ha sincronizado con internet: ${hora}`, "si está mal, los reportes caen en el día equivocado; corrígela en la configuración de Ubuntu");
}

console.log(
  malos
    ? `\n✖ Hay ${malos} cosa(s) que arreglar antes de abrir${dudosos ? ` y ${dudosos} por revisar` : ""}.\n`
    : dudosos
      ? `\n⚠ Todo funciona; ${dudosos} cosa(s) por revisar.\n`
      : "\n✔ Todo listo para el servicio.\n",
);
process.exit(malos ? 1 : 0);
