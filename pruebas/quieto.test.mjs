// scripts/quieto.mjs: la actualización automática sólo reinicia cuando no estorba.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import Database from "better-sqlite3";
import { migrar } from "../lib/db/migraciones.mjs";
import { motivoParaEsperar } from "../scripts/quieto.mjs";

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const ZONA = "America/Mexico_City"; // UTC-6 todo el año
const A_LAS_2PM = new Date("2026-12-18T20:00:00.000Z");
const A_LAS_4AM = new Date("2026-12-19T10:00:00.000Z"); // la madrugada siguiente
const antes = (fecha, min) => new Date(fecha.getTime() - min * 60_000).toISOString();

function base(ruta = ":memory:") {
  const db = new Database(ruta);
  migrar(db, () => {});
  db.pragma("foreign_keys = OFF"); // basta con cuentas sueltas, sin mesas ni empleados
  return db;
}
const abrirCuenta = (db, abierta, cerrada = null) =>
  db.prepare("INSERT INTO cuentas (mesa_id, estado, abierta_en, cerrada_en) VALUES (1, ?, ?, ?)").run(cerrada ? "cerrada" : "abierta", abierta, cerrada);

test("sin movimiento ni cuentas abiertas: se puede reiniciar", () => {
  const db = base();
  assert.equal(motivoParaEsperar(db, A_LAS_2PM, ZONA), null, "base vacía");
  abrirCuenta(db, antes(A_LAS_2PM, 120), antes(A_LAS_2PM, 60));
  assert.equal(motivoParaEsperar(db, A_LAS_2PM, ZONA), null, "la última se cerró hace una hora");
});

test("si hubo movimiento en los últimos 20 minutos, espera", () => {
  const db = base();
  abrirCuenta(db, antes(A_LAS_2PM, 90), antes(A_LAS_2PM, 7));
  assert.equal(motivoParaEsperar(db, A_LAS_2PM, ZONA), "hubo movimiento hace 7 min");
  // También de madrugada: alguien está trabajando.
  abrirCuenta(db, antes(A_LAS_4AM, 3));
  assert.equal(motivoParaEsperar(db, A_LAS_4AM, ZONA), "hubo movimiento hace 3 min");
});

test("con cuentas abiertas espera, salvo de madrugada (una cuenta olvidada no la frena)", () => {
  const db = base();
  abrirCuenta(db, antes(A_LAS_2PM, 120));
  assert.equal(motivoParaEsperar(db, A_LAS_2PM, ZONA), "hay 1 cuenta abierta");
  abrirCuenta(db, antes(A_LAS_2PM, 100));
  assert.equal(motivoParaEsperar(db, A_LAS_2PM, ZONA), "hay 2 cuentas abiertas");
  assert.equal(motivoParaEsperar(db, A_LAS_4AM, ZONA), null);
});

test("como comando: sale con 0 si está quieto y con 1 y el motivo si no", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comandas-quieto-"));
  try {
    const ruta = path.join(dir, "comandas.db");
    const correr = () => spawnSync(process.execPath, [path.join(RAIZ, "scripts", "quieto.mjs")], { cwd: dir, env: { ...process.env, DB_PATH: ruta }, encoding: "utf8" });
    let r = correr();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /todavía no hay base/);

    const db = base(ruta);
    abrirCuenta(db, new Date(Date.now() - 2 * 60_000).toISOString());
    db.close();
    r = correr();
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stdout, /hubo movimiento hace 2 min/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
