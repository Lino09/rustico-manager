#!/usr/bin/env node
// Empleados desde la terminal de la máquina del local (lo normal es Admin → Empleados).
//
//   npm run empleados -- listar
//   npm run empleados -- agregar <rol> <pin> <nombre...>    rol: mesero | cocina | caja | admin
//   npm run empleados -- pin <id> <pin-nuevo>
//   npm run empleados -- desbloquear <id>                  tras 5 PIN equivocados (si no hay admin que lo haga)
//   npm run empleados -- desactivar <id>
//
// El formato del hash debe coincidir con lib/auth.ts (scrypt$sal$hash).
import crypto from "node:crypto";
import "./entorno.mjs";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { migrar } from "../lib/db/migraciones.mjs";

const RUTA = process.env.DB_PATH ?? path.join(process.cwd(), "data", "comandas.db");
const ROLES = ["mesero", "cocina", "caja", "admin"];
const PIN = /^\d{6}$/; // igual que PIN_VALIDO en lib/auth.ts

function hashPin(pin) {
  const sal = crypto.randomBytes(16);
  return `scrypt$${sal.toString("base64url")}$${crypto.scryptSync(pin, sal, 32).toString("base64url")}`;
}

function salir(msg) {
  console.error(msg);
  process.exit(1);
}

fs.mkdirSync(path.dirname(RUTA), { recursive: true });
const db = new Database(RUTA);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");
migrar(db);

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case "listar": {
    const ahora = new Date().toISOString();
    const filas = db.prepare("SELECT id, nombre, rol, activo, bloqueado_hasta FROM empleados ORDER BY activo DESC, nombre").all();
    console.table(
      filas.map(({ bloqueado_hasta, ...f }) => ({ ...f, activo: f.activo ? "sí" : "no", bloqueado: bloqueado_hasta && bloqueado_hasta > ahora ? "SÍ" : "" })),
    );
    break;
  }
  case "agregar": {
    const [rol, pin, ...nombre] = args;
    if (!ROLES.includes(rol)) salir(`Rol inválido. Usa: ${ROLES.join(", ")}`);
    if (!PIN.test(pin ?? "")) salir("El PIN debe tener 6 dígitos.");
    if (!nombre.length) salir("Falta el nombre.");
    try {
      const r = db.prepare("INSERT INTO empleados (nombre, rol, pin_hash) VALUES (?, ?, ?)").run(nombre.join(" "), rol, hashPin(pin));
      console.log(`Agregado #${r.lastInsertRowid}: ${nombre.join(" ")} (${rol})`);
    } catch (e) {
      salir(e.code === "SQLITE_CONSTRAINT_UNIQUE" ? "Ya hay un empleado activo con ese nombre." : e.message);
    }
    break;
  }
  case "pin": {
    const [id, pin] = args;
    if (!PIN.test(pin ?? "")) salir("El PIN debe tener 6 dígitos.");
    const r = db.prepare("UPDATE empleados SET pin_hash = ?, fallos = 0, bloqueado_hasta = NULL WHERE id = ?").run(hashPin(pin), Number(id));
    if (!r.changes) salir(`No existe el empleado #${id}.`);
    db.prepare("DELETE FROM sesiones WHERE empleado_id = ?").run(Number(id)); // cierra sus sesiones abiertas
    console.log(`PIN cambiado para #${id}; sus sesiones se cerraron.`);
    break;
  }
  case "desbloquear": {
    const [id] = args;
    const r = db.prepare("UPDATE empleados SET fallos = 0, bloqueado_hasta = NULL WHERE id = ?").run(Number(id));
    if (!r.changes) salir(`No existe el empleado #${id}. Mira los números con: npm run empleados -- listar`);
    console.log(`Empleado #${id} desbloqueado. Si no fue esa persona quien se equivocó, cámbiale el PIN: npm run empleados -- pin ${id} <pin-nuevo>`);
    break;
  }
  case "desactivar": {
    const [id] = args;
    const r = db.prepare("UPDATE empleados SET activo = 0 WHERE id = ?").run(Number(id));
    if (!r.changes) salir(`No existe el empleado #${id}.`);
    db.prepare("DELETE FROM sesiones WHERE empleado_id = ?").run(Number(id));
    console.log(`Empleado #${id} desactivado; sus sesiones se cerraron.`);
    break;
  }
  default:
    salir("Uso: listar | agregar <rol> <pin> <nombre...> | pin <id> <pin> | desbloquear <id> | desactivar <id>");
}
