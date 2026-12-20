// Después de actualizar, las pantallas que ya estaban abiertas tienen que darse cuenta y recargarse:
// si no, siguen con el programa viejo (p. ej. el mesero no ve "¿Cuántos van?" de Incluye).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { entrar, escucharEventos, URL_BASE } from "./ayuda.mjs";

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

test("el servidor manda su versión al conectar, y es la que traen dentro las pantallas", async () => {
  const buildId = fs.readFileSync(path.join(RAIZ, ".next", "BUILD_ID"), "utf8").trim();
  const mesero = await entrar("Mesero Prueba");
  const ev = await escucharEventos(mesero);
  try {
    const hola = await ev.esperar((e) => e.tipo === "hola", "el hola");
    assert.equal(hola.version, buildId, "la versión del hola es la de la compilación que corre");
  } finally {
    ev.cerrar();
  }

  // El programa de la pantalla del mesero lleva la misma versión grabada. La página carga unas
  // partes y ésas cargan otras: se siguen todas las que se nombran.
  const ref = /(?:\/_next\/)?static\/chunks\/[\w.-]+\.js/g;
  const pendientes = [`${URL_BASE}/mesero`];
  const vistos = new Set(pendientes);
  let encontrada = false;
  while (pendientes.length && !encontrada && vistos.size < 400) {
    const texto = await (await fetch(pendientes.shift())).text();
    if (texto.includes(JSON.stringify(buildId))) encontrada = true;
    for (const [m] of texto.matchAll(ref)) {
      const url = `${URL_BASE}/_next/${m.replace(/^\/_next\//, "")}`;
      if (vistos.has(url)) continue;
      vistos.add(url);
      pendientes.push(url);
    }
  }
  assert.ok(vistos.size > 1, "la página carga su JavaScript");
  assert.ok(encontrada, `ningún script de /mesero (${vistos.size - 1} revisados) trae la versión ${buildId}`);
});

test("una pantalla sabe si el servidor es de otra versión", async () => {
  process.env.VERSION_APP = "v-pantalla";
  const { esOtraVersion, VERSION_PANTALLA } = await import("../lib/cliente/version.ts");
  assert.equal(VERSION_PANTALLA, "v-pantalla");
  assert.equal(esOtraVersion("v-servidor-nuevo"), true);
  assert.equal(esOtraVersion("v-pantalla"), false);
  assert.equal(esOtraVersion(undefined), false, "un servidor viejo no manda versión: no se recarga en vano");
});
