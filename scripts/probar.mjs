#!/usr/bin/env node
// Pruebas automáticas contra un servidor de verdad, con una base nueva que se tira al final.
//
//   npm run probar                 compila (next build) y corre todas las pruebas de pruebas/
//   npm run probar -- --sin-build  usa la compilación que ya hay (más rápido si no cambió el código)
//   npm run probar -- caja         sólo los archivos de pruebas/ cuyo nombre contenga "caja"
//
// No toca data/comandas.db: crea una base temporal con empleados de prueba y el menú de
// scripts/menu-rustico.json, levanta `next start` en el puerto 3299 y corre `node --test`.
// No se corre en el servidor del restaurante: el build reemplazaría el que está en uso.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PUERTO = 3299;
const args = process.argv.slice(2);
const sinBuild = args.includes("--sin-build");
const filtro = args.find((a) => !a.startsWith("--"));

function salir(msg) {
  console.error(msg);
  process.exit(1);
}

try {
  execFileSync("systemctl", ["is-active", "--quiet", "comandas"], { stdio: "ignore" });
  salir("El servicio comandas está corriendo en esta máquina: las pruebas no se corren en el servidor del restaurante.");
} catch {
  // no hay servicio (o no hay systemd): es una máquina de desarrollo
}

// Si ya hay algo en el puerto, el servidor de la prueba no arranca pero el chequeo de abajo le
// contestaría al otro (con otra base): las pruebas correrían contra datos que no son suyos.
if (await fetch(`http://127.0.0.1:${PUERTO}/api/salud`).then(() => true, () => false)) {
  salir(`Ya hay un servidor en el puerto ${PUERTO}; apágalo primero (fuser -k ${PUERTO}/tcp).`);
}

const raiz = process.cwd();
const next = path.join(raiz, "node_modules", ".bin", "next");
if (!sinBuild) execFileSync(next, ["build"], { stdio: "inherit" });
else if (!fs.existsSync(path.join(raiz, ".next", "BUILD_ID"))) salir("No hay compilación: corre sin --sin-build.");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "comandas-prueba-"));
const env = {
  ...process.env,
  DB_PATH: path.join(tmp, "comandas.db"),
  RESPALDO_DIR: path.join(tmp, "respaldos"),
  RESPALDO_COPIA: "",
  PRINTER_URL: "", // sin impresora: los tickets salen a la consola
  PRINTER_CAJA_URL: "", // si no, un .env.production con la de verdad se colaría aquí
  PORT: String(PUERTO),
};
const correr = (script, ...a) => execFileSync(process.execPath, [script, ...a], { env, cwd: raiz, stdio: "pipe" });

let servidor;
let codigo = 1;
try {
  // Empleados de prueba (pruebas/ayuda.mjs los conoce por nombre) y el menú real.
  correr("scripts/empleados.mjs", "agregar", "admin", "999999", "Admin", "Prueba");
  correr("scripts/empleados.mjs", "agregar", "caja", "567856", "Caja", "Prueba");
  correr("scripts/empleados.mjs", "agregar", "mesero", "123412", "Mesero", "Prueba");
  correr("scripts/menu.mjs", "cargar", "scripts/menu-rustico.json");

  const log = fs.openSync(path.join(tmp, "servidor.log"), "w");
  servidor = spawn(next, ["start", "-p", String(PUERTO)], { env, cwd: raiz, stdio: ["ignore", log, log] });
  let termino = false;
  servidor.on("exit", () => (termino = true));
  const url = `http://127.0.0.1:${PUERTO}`;
  let listo = false;
  for (let i = 0; i < 60 && !listo && !termino; i++) {
    await new Promise((r) => setTimeout(r, 500));
    listo = !termino && (await fetch(`${url}/api/salud`).then((r) => r.ok, () => false));
  }
  if (!listo) throw new Error(`el servidor no arrancó; ver ${path.join(tmp, "servidor.log")}`);

  const archivos = fs
    .readdirSync(path.join(raiz, "pruebas"))
    .filter((f) => f.endsWith(".test.mjs") && (!filtro || f.includes(filtro)))
    .map((f) => path.join("pruebas", f));
  if (!archivos.length) throw new Error(`no hay pruebas que coincidan con "${filtro}"`);
  try {
    // strip-types: pruebas/calculos.test.mjs importa lib/*.ts sin compilar.
    const banderas = ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
    execFileSync(process.execPath, [...banderas, "--test", "--test-concurrency=1", ...archivos], {
      env: { ...env, PRUEBA_URL: url },
      cwd: raiz,
      stdio: "inherit",
    });
    codigo = 0;
  } catch {
    codigo = 1; // node --test ya mostró qué falló
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
} finally {
  servidor?.kill();
  if (codigo === 0) fs.rmSync(tmp, { recursive: true, force: true });
  else console.error(`Base y log de la prueba en ${tmp}`);
}
process.exit(codigo);
