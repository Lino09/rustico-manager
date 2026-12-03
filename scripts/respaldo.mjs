#!/usr/bin/env node
// Respaldos de la base desde la terminal.
//
//   npm run respaldo                      hace un respaldo ahora
//   npm run respaldo -- si-cambio         sólo si hubo cambios desde el último (lo usa el timer)
//   npm run respaldo -- lista             muestra los respaldos que hay
//   npm run respaldo -- restaurar <archivo>
//        Vuelve la base a como estaba en ese respaldo. EL SERVIDOR DEBE ESTAR DETENIDO
//        (sudo systemctl stop comandas). Antes guarda la base actual como respaldo "previo".
//
// Carpetas: RESPALDO_DIR (por defecto data/respaldos) y RESPALDO_COPIA (opcional, p. ej. una USB).
import "./entorno.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { carpetasRespaldo, listarRespaldos, respaldar, rutaDb, verificarRespaldo } from "../lib/db/respaldo.mjs";

const [, , comando = "hacer", ...args] = process.argv;
const mb = (b) => `${(b / 1024 / 1024).toFixed(2)} MB`;

function salir(msg) {
  console.error(msg);
  process.exit(1);
}

/** ¿Está corriendo? Pregunta a systemd y además al puerto configurado (por si se arrancó a mano). */
async function servidorCorriendo() {
  try {
    execFileSync("systemctl", ["is-active", "--quiet", "comandas"], { stdio: "ignore" });
    return true; // salió con 0: el servicio está activo
  } catch {
    // inactivo, o no hay systemd: se revisa el puerto
  }
  const puerto = process.env.PORT || 3000;
  try {
    await fetch(`http://127.0.0.1:${puerto}/api/salud`, { signal: AbortSignal.timeout(1500) });
    return true; // cualquier respuesta: algo escucha ahí
  } catch {
    return false;
  }
}

function informar(r) {
  if (!r.hecho) return console.log(`No hizo falta: ${r.razon}.`);
  console.log(`Respaldo listo: ${r.ruta} (${mb(r.bytes)})`);
  if (r.borrados.length) console.log(`Rotación: se borraron ${r.borrados.length} respaldo(s) viejo(s).`);
  if (r.copia) console.log(`Copia: ${r.copia}`);
  if (r.errorCopia) {
    console.error(`OJO: no se pudo dejar la copia: ${r.errorCopia}`);
    process.exitCode = 2;
  }
}

switch (comando) {
  case "hacer":
  case "si-cambio": {
    if (!fs.existsSync(rutaDb())) salir(`No existe la base en ${rutaDb()}`);
    informar(await respaldar({ motivo: comando === "hacer" ? "manual" : null, siCambio: comando === "si-cambio" }));
    break;
  }

  case "lista": {
    const { principal, copia } = carpetasRespaldo();
    for (const carpeta of [principal, copia].filter(Boolean)) {
      const lista = listarRespaldos(carpeta);
      console.log(`\n${carpeta} (${lista.length})`);
      for (const r of lista) console.log(`  ${r.nombre}  ${mb(r.bytes)}`);
    }
    break;
  }

  case "restaurar": {
    const elegido = args[0];
    if (!elegido) salir("Uso: npm run respaldo -- restaurar <archivo>   (ver: npm run respaldo -- lista)");
    const { principal } = carpetasRespaldo();
    const ruta = fs.existsSync(elegido) ? elegido : path.join(principal, elegido);
    if (!fs.existsSync(ruta)) salir(`No encuentro ${elegido}`);
    if (await servidorCorriendo()) {
      salir("El servidor está corriendo. Deténlo primero:  sudo systemctl stop comandas");
    }
    try {
      verificarRespaldo(ruta);
    } catch (e) {
      salir(`Ese archivo no sirve: ${e.message}`);
    }
    const db = rutaDb();
    if (fs.existsSync(db)) {
      const previo = await respaldar({ motivo: "previo" });
      console.log(`La base actual quedó guardada en ${previo.ruta}`);
    }
    // Copia al lado y renombra: el cambio es de golpe. El -wal/-shm viejo ya no aplica.
    const temporal = `${db}.restaurando`;
    fs.copyFileSync(ruta, temporal);
    for (const f of [`${db}-wal`, `${db}-shm`]) fs.rmSync(f, { force: true });
    fs.renameSync(temporal, db);
    console.log(`Base restaurada desde ${path.basename(ruta)}. Ya puedes arrancar el servidor:  sudo systemctl start comandas`);
    break;
  }

  default:
    salir("Comandos: hacer | si-cambio | lista | restaurar <archivo>");
}
