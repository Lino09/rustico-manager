// ¿Mañana o tarde? Se elige al abrir el turno, se puede poner o cambiar mientras está abierto,
// y sale en el ticket de corte, el PDF del cierre y los reportes.
// Con servidor e impresora propios: abre y cierra turnos sin estorbar a las demás pruebas.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { entrar, esperar, impresoraDePrueba, servidorPropio } from "./ayuda.mjs";

let srv, imp, caja, mesero, admin;
before(async () => {
  imp = await impresoraDePrueba();
  srv = await servidorPropio({ PRINTER_URL: imp.url });
  [caja, mesero, admin] = await Promise.all([entrar("Caja Prueba", srv.url), entrar("Mesero Prueba", srv.url), entrar("Admin Prueba", srv.url)]);
});
after(async () => {
  await srv?.cerrar();
  await imp?.apagar();
});

const estado = async () => (await caja.get("/api/caja")).j.estado;
const cerrar = async () => {
  const e = await estado();
  const r = await caja.post("/api/caja", { accion: "turno.cerrar", efectivoContadoCentavos: e.resumen.efectivoEsperadoCentavos });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return e.turno.id;
};
/** El texto del PDF (sin comprimir): pdfkit escribe cada trozo como <hex> en WinAnsi. */
const textoPdf = (bytes) =>
  [...bytes.toString("latin1").matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => Buffer.from(m[1], "hex").toString("latin1")).join("");

test("sin turno abierto no hay a quién ponerle nombre", async () => {
  const r = await caja.post("/api/caja", { accion: "turno.nombre", nombre: "tarde" });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /No hay un turno abierto/);
});

let turnoManana;
test("al abrir se dice qué turno es; el corte impreso lo dice", async () => {
  const r = await caja.post("/api/caja", { accion: "turno.abrir", fondoCentavos: 50_000, nombre: "manana" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal((await estado()).turno.nombre, "manana");
  assert.equal((await caja.post("/api/caja", { accion: "turno.abrir", fondoCentavos: 0, nombre: "noche" })).status, 400);

  turnoManana = await cerrar();
  const corte = await esperar(() => imp.trabajos.find((t) => t.includes("CORTE DE CAJA") && t.includes(`Turno #${turnoManana}`)), 8000, "el corte");
  assert.match(corte, /TURNO DE LA MA.ANA/);

  const pdf = await fetch(`${srv.url}/api/caja/cierre?turno=${turnoManana}`, { headers: { cookie: caja.cookie } });
  assert.equal(pdf.status, 200);
  assert.ok(textoPdf(Buffer.from(await pdf.arrayBuffer())).includes(`(#${turnoManana})`), "el PDF dice el turno");
});

test("un turno abierto sin decir (pantalla vieja) se puede asignar y cambiar; el mesero no", async () => {
  let r = await caja.post("/api/caja", { accion: "turno.abrir", fondoCentavos: 50_000 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal((await estado()).turno.nombre, null);

  r = await caja.post("/api/caja", { accion: "turno.nombre", nombre: "manana" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal((await estado()).turno.nombre, "manana");
  r = await caja.post("/api/caja", { accion: "turno.nombre", nombre: "tarde" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal((await estado()).turno.nombre, "tarde");

  assert.equal((await mesero.post("/api/caja", { accion: "turno.nombre", nombre: "manana" })).status, 403);
  assert.equal((await caja.post("/api/caja", { accion: "turno.nombre", nombre: "noche" })).status, 400);

  // Sólo cambia el abierto: el de la mañana ya cerrado se queda igual.
  const turnoTarde = await cerrar();
  const corte = await esperar(() => imp.trabajos.find((t) => t.includes("CORTE DE CAJA") && t.includes(`Turno #${turnoTarde}`)), 8000, "el corte");
  assert.ok(corte.includes("TURNO DE LA TARDE"));

  const { j } = await admin.get("/api/reportes?periodo=hoy");
  const nombres = Object.fromEntries(j.reporte.turnos.map((t) => [t.id, t.nombre]));
  assert.equal(nombres[turnoManana], "manana");
  assert.equal(nombres[turnoTarde], "tarde");
});

test("reimprimir un corte de un turno sin nombre no truena", async () => {
  // Un turno de antes: se abre y se cierra sin decir cuál.
  assert.equal((await caja.post("/api/caja", { accion: "turno.abrir", fondoCentavos: 0 })).status, 200);
  const id = await cerrar();
  const corte = await esperar(() => imp.trabajos.find((t) => t.includes("CORTE DE CAJA") && t.includes(`Turno #${id}`)), 8000, "el corte");
  assert.ok(!corte.includes("TURNO DE LA"));
});
