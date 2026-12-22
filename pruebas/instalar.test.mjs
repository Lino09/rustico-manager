// Cada sección se instala como app, y la página principal también ("Rústico"), con su ícono.
import assert from "node:assert/strict";
import { test } from "node:test";
import { URL_BASE } from "./ayuda.mjs";

const html = async (ruta) => (await fetch(URL_BASE + ruta)).text();
const manifiestoDe = (pagina) => pagina.match(/<link rel="manifest" href="([^"]+)"/g) ?? [];

test("la página principal se instala como Rústico y abarca todas las secciones", async () => {
  const pagina = await html("/");
  assert.match(pagina, /<title>Rústico<\/title>/);
  assert.doesNotMatch(pagina, /Comandas<\/h1>/);
  assert.deepEqual(manifiestoDe(pagina), ['<link rel="manifest" href="/rustico.webmanifest"']);
  const r = await fetch(`${URL_BASE}/rustico.webmanifest`);
  assert.match(r.headers.get("content-type"), /manifest\+json/);
  const m = await r.json();
  assert.deepEqual([m.name, m.short_name, m.id, m.start_url, m.scope, m.display], ["Rústico", "Rústico", "/", "/", "/", "standalone"]);
  for (const i of m.icons) assert.equal((await fetch(URL_BASE + i.src)).status, 200, i.src);
  assert.ok(m.icons.some((i) => i.purpose === "maskable"));
  for (const s of ["mesero", "cocina", "caja", "admin"]) assert.match(pagina, new RegExp(`href="/${s}"`));
});

test("cada sección sigue con su propio manifiesto (no el de la principal)", async () => {
  for (const s of ["mesero", "cocina", "caja", "admin"]) {
    assert.deepEqual(manifiestoDe(await html(`/${s}`)), [`<link rel="manifest" href="/${s}/manifest.webmanifest"`], s);
    const m = await (await fetch(`${URL_BASE}/${s}/manifest.webmanifest`)).json();
    assert.equal(m.scope, `/${s}`);
  }
});
