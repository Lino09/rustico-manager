// Efectivo del cajón: sacar y meter dinero a medio turno, compras pagadas del cajón y el corte.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { asegurarTurno, entrar, uuid } from "./ayuda.mjs";

let caja, admin;
before(async () => {
  [caja, admin] = await Promise.all([entrar("Caja Prueba"), entrar("Admin Prueba")]);
  await asegurarTurno(caja);
});

const resumen = async () => (await caja.get("/api/caja")).j.estado.resumen;
const mover = (tipo, montoCentavos, motivo, envioId = uuid()) => caja.post("/api/caja", { accion: "efectivo.registrar", envioId, tipo, montoCentavos, motivo });

test("una salida baja lo que debe haber y una entrada lo sube", async () => {
  const antes = await resumen();
  let r = await mover("salida", 15_000, "Gas");
  assert.equal(r.status, 200, JSON.stringify(r.j));
  r = await mover("entrada", 20_000, "Más cambio");
  assert.equal(r.status, 200, JSON.stringify(r.j));

  const despues = await resumen();
  assert.equal(despues.efectivoEsperadoCentavos, antes.efectivoEsperadoCentavos - 15_000 + 20_000);
  assert.equal(despues.salidasCentavos, antes.salidasCentavos + 15_000);
  assert.equal(despues.entradasCentavos, antes.entradasCentavos + 20_000);
  const gas = despues.movimientos.find((m) => m.motivo === "Gas");
  assert.equal(gas.tipo, "salida");
  assert.equal(gas.empleado, "Caja Prueba");
  assert.equal(gas.deCompra, false);
});

test("un reintento del mismo envío no saca dos veces", async () => {
  const antes = await resumen();
  const envioId = uuid();
  assert.equal((await mover("salida", 1_000, "Hielo", envioId)).status, 200);
  assert.equal((await mover("salida", 1_000, "Hielo", envioId)).status, 200);
  assert.equal((await resumen()).salidasCentavos, antes.salidasCentavos + 1_000);
});

test("no se puede sacar más de lo que hay en el cajón", async () => {
  const r0 = await resumen();
  const hay = r0.efectivoEsperadoCentavos + r0.propinasCentavos;
  const r = await mover("salida", hay + 100, "Retiro del dueño");
  assert.equal(r.status, 422, JSON.stringify(r.j));
  assert.match(r.j.error, /no alcanza/);
});

test("anular un movimiento lo quita del corte", async () => {
  const antes = await resumen();
  await mover("salida", 5_000, "Adelanto de sueldo");
  const con = await resumen();
  const m = con.movimientos.find((x) => x.motivo === "Adelanto de sueldo");
  const r = await caja.post("/api/caja", { accion: "efectivo.anular", movimientoId: m.id });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const despues = await resumen();
  assert.equal(despues.efectivoEsperadoCentavos, antes.efectivoEsperadoCentavos);
  assert.ok(!despues.movimientos.some((x) => x.id === m.id));
});

test("una compra pagada del cajón sube el inventario y sale del efectivo", async () => {
  let r = await admin.post("/api/inventario", { accion: "insumo.guardar", nombre: "Hielo prueba caja", unidad: "pieza", minimo: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const insumoId = r.j.estado.insumos.find((i) => i.nombre === "Hielo prueba caja").id;

  // Sin costo no se puede pagar del cajón.
  r = await admin.post("/api/inventario", { accion: "compra", insumoId, cantidad: 10, pagadoDeCaja: true });
  assert.equal(r.status, 422, JSON.stringify(r.j));

  const antes = await resumen();
  r = await admin.post("/api/inventario", { accion: "compra", insumoId, cantidad: 10, costoTotalCentavos: 8_000, nota: "Hielera", pagadoDeCaja: true });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.estado.insumos.find((i) => i.id === insumoId).stock, 10);

  const despues = await resumen();
  assert.equal(despues.efectivoEsperadoCentavos, antes.efectivoEsperadoCentavos - 8_000);
  const m = despues.movimientos.at(-1);
  assert.equal(m.tipo, "salida");
  assert.equal(m.deCompra, true);
  assert.equal(m.motivo, "Compra: Hielo prueba caja (Hielera)");
});

test("el corte cuadra con las entradas y salidas, y sin turno no se puede mover dinero", async () => {
  const r0 = await resumen();
  const cerrar = await caja.post("/api/caja", { accion: "turno.cerrar", efectivoContadoCentavos: r0.efectivoEsperadoCentavos });
  assert.equal(cerrar.status, 200, JSON.stringify(cerrar.j));
  assert.equal(cerrar.j.corte.diferenciaCentavos, 0);
  assert.ok(cerrar.j.corte.movimientos.length >= 3);

  const r = await mover("salida", 1_000, "Gas");
  assert.equal(r.status, 409);
  assert.equal(r.j.sinTurno, true);
  await asegurarTurno(caja);
});
