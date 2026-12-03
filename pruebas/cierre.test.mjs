// PDF del cierre: se descarga al cerrar el turno (en el celular de quien hace el corte) o después desde Reportes.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, test } from "node:test";
import { asegurarTurno, catalogo, clienteCon, entrar, pedir, URL_BASE, uuid } from "./ayuda.mjs";

let caja, mesero, admin, menu, turnoId;
before(async () => {
  [caja, mesero, admin, menu] = await Promise.all([entrar("Caja Prueba"), entrar("Mesero Prueba"), entrar("Admin Prueba"), catalogo()]);
  // Un turno nuevo sólo para esta prueba.
  const { j } = await caja.get("/api/caja");
  if (j.estado.turno) {
    const r = await caja.post("/api/caja", { accion: "turno.cerrar", efectivoContadoCentavos: j.estado.resumen.efectivoEsperadoCentavos });
    assert.equal(r.status, 200, JSON.stringify(r.j));
  }
  await asegurarTurno(caja, 100_000);
});
// Las pruebas que siguen esperan un turno abierto.
after(() => asegurarTurno(caja));

/** Descarga el PDF tal cual: { status, tipo, disposicion, bytes }. */
async function bajar(cliente, turno) {
  const r = await fetch(`${URL_BASE}/api/caja/cierre?turno=${turno}`, { headers: cliente.cookie ? { cookie: cliente.cookie } : {} });
  return { status: r.status, tipo: r.headers.get("content-type"), disposicion: r.headers.get("content-disposition"), bytes: Buffer.from(await r.arrayBuffer()) };
}

/** El texto del PDF (sin comprimir): pdfkit escribe cada trozo como <hex> en WinAnsi. */
const textoDe = (pdf) =>
  [...pdf.toString("latin1").matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => Buffer.from(m[1], "hex").toString("latin1")).join("");

test("un turno con ventas, propinas, una cancelación y una salida, cerrado con faltante", async () => {
  const [a, b] = menu.sencillos;
  const c1 = await pedir(mesero, menu.mesas[6].id, [{ productoId: a.id, cantidad: 2 }], { tipo: "nueva", nombre: "Cierre 1" });
  const c2 = await pedir(mesero, menu.mesas[6].id, [{ productoId: b.id, cantidad: 1 }, { productoId: a.id, cantidad: 1 }], { tipo: "nueva", nombre: "Cierre 2" });
  let r = await caja.post("/api/comandas/acciones", {
    accion: "cancelar", envioId: uuid(), comandaId: c2.id, lineaId: c2.lineas[1].id, motivo: "Se quemó en la plancha", preparada: true,
  });
  assert.equal(r.status, 200, JSON.stringify(r.j));

  const cobrar = (cuentaId, metodo, montoCentavos, propinaCentavos) =>
    caja.post("/api/caja", { accion: "pago.registrar", envioId: uuid(), cuentaId, metodo, montoCentavos, propinaCentavos });
  assert.equal((await cobrar(c1.cuentaId, "efectivo", a.precioCentavos * 2, 5000)).status, 200);
  assert.equal((await cobrar(c2.cuentaId, "tarjeta", b.precioCentavos, 2000)).status, 200);
  r = await caja.post("/api/caja", { accion: "efectivo.registrar", envioId: uuid(), tipo: "salida", montoCentavos: 15000, motivo: "Hielo" });
  assert.equal(r.status, 200, JSON.stringify(r.j));

  const { j } = await caja.get("/api/caja");
  turnoId = j.estado.turno.id;
  const esperado = j.estado.resumen.efectivoEsperadoCentavos;
  // Antes de cerrar no hay reporte: los números todavía cambian.
  const abierto = await bajar(caja, turnoId);
  assert.equal(abierto.status, 409);

  r = await caja.post("/api/caja", { accion: "turno.cerrar", efectivoContadoCentavos: esperado - 1000, notas: "Faltó cambio de un billete" });
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

test("quien cerró baja el PDF con el corte, lo vendido y lo cancelado", async () => {
  const pdf = await bajar(caja, turnoId);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.tipo, "application/pdf");
  assert.match(pdf.disposicion, /^attachment; filename="cierre-\d{4}-\d{2}-\d{2}-turno-\d+\.pdf"$/);
  assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");
  if (process.env.GUARDAR_PDF) fs.writeFileSync(process.env.GUARDAR_PDF, pdf.bytes);

  const texto = textoDe(pdf.bytes);
  const [a, b] = menu.sencillos;
  for (const esperado of [
    "Reporte del cierre",
    `Turno #${turnoId}`,
    "Caja Prueba",
    "Falta $10.00",
    "Notas: Faltó cambio de un billete",
    "Hielo",
    "Se quemó en la plancha",
    "(ya hecho)",
    a.nombre,
    b.nombre,
    "Mesero Prueba",
    "Tarjeta",
  ]) {
    assert.ok(texto.includes(esperado), `el PDF dice "${esperado}"`);
  }
});

test("admin también lo baja; mesero no, y sin sesión tampoco", async () => {
  assert.equal((await bajar(admin, turnoId)).status, 200);
  assert.equal((await bajar(mesero, turnoId)).status, 403);
  assert.equal((await bajar(clienteCon(), turnoId)).status, 401);
});

test("turno que no existe o mal escrito", async () => {
  assert.equal((await bajar(caja, 999999)).status, 404);
  assert.equal((await bajar(caja, "abc")).status, 400);
});
