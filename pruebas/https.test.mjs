// deploy/https.sh con un Caddy de verdad (sin tocar el sistema: todo en una carpeta temporal y en
// puertos libres). Comprueba lo que haría un teléfono: bajar el certificado, entrar por https con
// él, iniciar sesión (cookie segura, revisión de origen) y recibir los eventos en vivo. Si la
// máquina no tiene `caddy` (ni COMANDAS_CADDY_BIN), se salta: lo de la laptop lo cuida `npm run revisar`.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { puertoLibre, servidorPropio } from "./ayuda.mjs";

const RAIZ = path.resolve(import.meta.dirname, "..");
const caddy = (() => {
  if (process.env.COMANDAS_CADDY_BIN) return process.env.COMANDAS_CADDY_BIN;
  try {
    return execFileSync("sh", ["-c", "command -v caddy"], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
})();
const opciones = { skip: caddy ? false : "no hay caddy en esta máquina", concurrency: false };
const PIN_CAJA = "567856";

let srv, tmp, env, puertoHttps, puertoHttp;
before(async () => {
  if (!caddy) return;
  srv = await servidorPropio({});
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "comandas-https-"));
  fs.mkdirSync(path.join(tmp, "deploy"));
  for (const f of ["https.sh", "Caddyfile"]) fs.copyFileSync(path.join(RAIZ, "deploy", f), path.join(tmp, "deploy", f));
  fs.writeFileSync(path.join(tmp, ".env.production"), `PRINTER_URL=tcp://10.0.0.9\nHOST=0.0.0.0\nPORT=${new URL(srv.url).port}\n`);
  [puertoHttps, puertoHttp] = [await puertoLibre(), await puertoLibre()];
  const caddyfile = path.join(tmp, "Caddyfile");
  const conCaddy = `"${caddy}"`;
  env = {
    ...process.env,
    XDG_DATA_HOME: path.join(tmp, "datos"),
    XDG_CONFIG_HOME: path.join(tmp, "conf"),
    PATH: `${path.dirname(caddy)}:${process.env.PATH}`,
    COMANDAS_SUDO: "",
    COMANDAS_CADDYFILE: caddyfile,
    COMANDAS_CADDY_CA: path.join(tmp, "datos", "caddy", "pki", "authorities", "local"),
    COMANDAS_REINICIAR: "true",
    COMANDAS_ARRANCAR_CADDY: `(${conCaddy} stop >/dev/null 2>&1 || true); ${conCaddy} start --config "${caddyfile}" --adapter caddyfile >"${path.join(tmp, "caddy.log")}" 2>&1`,
    COMANDAS_APAGAR_CADDY: `${conCaddy} stop >/dev/null 2>&1`,
    COMANDAS_HTTPS_PUERTO: String(puertoHttps),
    COMANDAS_HTTP_PUERTO: String(puertoHttp),
    COMANDAS_IP_LIBRE: "1",
    COMANDAS_SIN_PREGUNTAR: "1",
    COMANDAS_PERMITIR_ROOT: "1",
    PORT: new URL(srv.url).port,
  };
  // Había otro Caddyfile (p. ej. el de ejemplo del paquete): se guarda.
  fs.writeFileSync(caddyfile, ":80 {\n\trespond \"hola\"\n}\n");
});
after(async () => {
  if (!caddy) return;
  spawnSync(caddy, ["stop"], { env, stdio: "ignore" });
  await srv?.cerrar();
  if (!process.env.COMANDAS_GUARDAR_TMP) fs.rmSync(tmp, { recursive: true, force: true });
  else console.log("tmp:", tmp);
});

const correr = (...args) => spawnSync("bash", [path.join(tmp, "deploy", "https.sh"), ...args], { env, encoding: "utf8", timeout: 120_000 });
// HOST como lo leería el servicio de .env.production.
const revisar = (host) =>
  spawnSync(process.execPath, [path.join(RAIZ, "scripts", "revisar.mjs")], { env: { ...env, HOST: host }, encoding: "utf8", timeout: 60_000 }).stdout;
const seccionHttps = (salida) => salida.split("\nHTTPS\n")[1]?.split("\n\n")[0] ?? "";

/** Una petición como la de un teléfono que ya instaló el certificado. */
function pedir(ruta, { ca, metodo = "GET", cuerpo, cookie, hasta } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: "127.0.0.1",
        port: puertoHttps,
        path: ruta,
        method: metodo,
        ca,
        headers: {
          ...(cuerpo ? { "content-type": "application/json", origin: `https://127.0.0.1:${puertoHttps}` } : {}),
          ...(cookie ? { cookie } : {}),
        },
      },
      (r) => {
        let texto = "";
        r.on("data", (d) => {
          texto += d;
          if (hasta && hasta.test(texto)) {
            r.destroy();
            resolve({ status: r.statusCode, headers: r.headers, texto });
          }
        });
        r.on("end", () => resolve({ status: r.statusCode, headers: r.headers, texto }));
      },
    );
    req.on("error", reject);
    req.end(cuerpo ? JSON.stringify(cuerpo) : undefined);
  });
}

test("https.sh: pone Caddy delante, y un teléfono con el certificado entra, inicia sesión y recibe eventos", opciones, async () => {
  assert.match(seccionHttps(revisar("0.0.0.0")), /Sin HTTPS/);

  const r = correr("127.0.0.1");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Listo: https:\/\/127\.0\.0\.1 funciona/);
  assert.match(r.stdout, /Certificado de CA/);

  // .env.production: HOST cambia a 127.0.0.1 una sola vez, lo demás se queda.
  const envProd = fs.readFileSync(path.join(tmp, ".env.production"), "utf8");
  assert.deepEqual(envProd.match(/^HOST=.*$/gm), ["HOST=127.0.0.1"]);
  assert.match(envProd, /^PRINTER_URL=tcp:\/\/10\.0\.0\.9$/m);
  assert.match(fs.readFileSync(env.COMANDAS_CADDYFILE + ".antes-de-comandas", "utf8"), /respond "hola"/);

  // El certificado: archivo normal en Android (si no, Chrome lo manda al instalador y no se guarda);
  // tipo de certificado en iPhone (para "Perfil descargado").
  const bajar = (ua) => fetch(`http://127.0.0.1:${puertoHttp}/certificado`, { headers: { "user-agent": ua } });
  const android = await bajar("Mozilla/5.0 (Linux; Android 14; SM-X200) Chrome/131.0 Safari/537.36");
  assert.equal(android.headers.get("content-type"), "application/octet-stream");
  assert.match(android.headers.get("content-disposition"), /rustico-certificado\.crt/);
  const ca = await android.text();
  assert.match(ca, /^-----BEGIN CERTIFICATE-----/);
  assert.equal((await bajar("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).headers.get("content-type"), "application/x-x509-ca-cert");
  // Lo demás por http se manda a https.
  const redir = await fetch(`http://127.0.0.1:${puertoHttp}/caja`, { redirect: "manual" });
  assert.equal(redir.status, 301);
  assert.match(redir.headers.get("location"), /^https:\/\/127\.0\.0\.1/);

  // Sin el certificado, no confía; con él, sí.
  await assert.rejects(pedir("/api/salud"), /self-signed|unable to verify|certificate/i);
  assert.equal((await pedir("/api/salud", { ca })).status, 200);
  const manifiesto = JSON.parse((await pedir("/caja/manifest.webmanifest", { ca })).texto);
  assert.equal(manifiesto.display, "standalone");

  // Entrar con PIN a través de Caddy: la cookie sale "Secure" y el origen https se acepta.
  const empleados = JSON.parse((await pedir("/api/empleados", { ca })).texto).empleados;
  const cajero = empleados.find((e) => e.nombre === "Caja Prueba");
  const sesion = await pedir("/api/sesion", { ca, metodo: "POST", cuerpo: { empleadoId: cajero.id, pin: PIN_CAJA } });
  assert.equal(sesion.status, 200, sesion.texto);
  const cookie = sesion.headers["set-cookie"].find((c) => c.startsWith("comandas_sesion="));
  assert.match(cookie, /;\s*Secure/i);
  // Los eventos en vivo pasan por Caddy sin quedarse en el búfer.
  const eventos = await pedir("/api/eventos", { ca, cookie: cookie.split(";")[0], hasta: /"tipo":"hola"/ });
  assert.match(eventos.texto, /"tipo":"hola"/);

  const despues = seccionHttps(revisar("127.0.0.1"));
  assert.match(despues, new RegExp(`✔ Se entra por https://127\\.0\\.0\\.1:${puertoHttps}`));
  assert.doesNotMatch(despues, /[✖⚠]/);
});

test("revisar avisa si el certificado ya no sirve (p. ej. Caddy apagado)", opciones, () => {
  spawnSync(caddy, ["stop"], { env, stdio: "ignore" });
  assert.match(seccionHttps(revisar("127.0.0.1")), /✖ (No se entra por https|Caddy no está corriendo)/);
});

test("https.sh quitar: vuelve a http, sin Caddy y sin tocar lo demás", opciones, async () => {
  const r = correr("quitar");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const envProd = fs.readFileSync(path.join(tmp, ".env.production"), "utf8");
  assert.doesNotMatch(envProd, /^HOST=/m);
  assert.doesNotMatch(envProd, /deploy\/https\.sh/);
  assert.match(envProd, /^PRINTER_URL=tcp:\/\/10\.0\.0\.9$/m);
  assert.match(envProd, /^PORT=\d+$/m);
  await assert.rejects(fetch(`http://127.0.0.1:${puertoHttp}/certificado`), "Caddy apagado");
});

test("https.sh: una IP que no es IP, o que no es de esta máquina, no se usa", opciones, () => {
  let r = correr("mi-laptop");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no es una IP/);
  const sinLibre = { ...env };
  delete sinLibre.COMANDAS_IP_LIBRE;
  r = spawnSync("bash", [path.join(tmp, "deploy", "https.sh"), "203.0.113.77"], { env: sinLibre, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no es de esta máquina/);
});
