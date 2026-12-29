// Recetas contra conteos: el gasto real entre conteos, qué se sugiere y qué no, y aceptar el cambio.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { catalogo, entrar, pedir } from "./ayuda.mjs";

let admin, mesero, menu, A, B;
before(async () => {
  [admin, mesero, menu] = await Promise.all([entrar("Admin Prueba"), entrar("Mesero Prueba"), catalogo()]);
  [A, B] = menu.sencillos.slice(8, 10);
});
const accion = async (a) => {
  const r = await admin.post("/api/inventario", a);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return r.j.estado;
};
const nuevo = async (nombre, unidad = "g") => {
  const id = (await accion({ accion: "insumo.guardar", nombre, unidad, minimo: 0, costoUnitarioCentavos: 10 })).insumos.find((i) => i.nombre === nombre).id;
  await accion({ accion: "compra", insumoId: id, cantidad: 10_000 });
  return id;
};
const contar = (insumoId, contado) => accion({ accion: "conteo", filas: [{ insumoId, contado }] });
const vender = (p, cantidad) => pedir(mesero, menu.mesas[5].id, [{ productoId: p.id, cantidad }]);
const todo = async () => (await admin.get("/api/inventario?ajustes=1")).j;
const de = async (id) => (await todo()).ajustes.find((a) => a.insumoId === id);

test("sugiere lo que de verdad se gastó, también en la preparación; compras y merma no estorban", async () => {
  const queso = await nuevo("Queso ajuste");
  const mezcla = (await accion({ accion: "preparacion.guardar", nombre: "Mezcla ajuste", unidad: "g", rinde: 1000, items: [{ insumoId: queso, cantidad: 500 }], preparaciones: [] })).preparaciones.find((p) => p.nombre === "Mezcla ajuste").id;
  await accion({ accion: "receta.guardar", productoId: A.id, items: [{ insumoId: queso, cantidad: 100 }], preparaciones: [{ preparacionId: mezcla, cantidad: 200 }] }); // 100 + 100
  assert.equal((await de(queso)).estado, "conteos");
  await contar(queso, 9000); // lo que faltaba antes del primer conteo no cuenta
  assert.equal((await de(queso)).estado, "conteos");

  await vender(A, 5); // según la receta, 1000 g
  await accion({ accion: "compra", insumoId: queso, cantidad: 2000 });
  await accion({ accion: "merma", insumoId: queso, cantidad: 500, nota: "Se echó a perder" });
  await contar(queso, 9000 - 1000 + 2000 - 500 - 200); // faltan 200: se gastaron 1200
  let a = await de(queso);
  assert.equal(a.estado, "ajustar");
  assert.deepEqual([a.periodos, a.segunRecetas, a.real, a.valorCentavos], [1, 1000, 1200, 2000]);
  assert.deepEqual(a.platillos, [{ nombre: A.nombre, parte: 1 }]);
  assert.deepEqual(a.lugares.map((l) => [l.tipo, l.cantidad, l.sugerida]), [["preparacion", 500, 600], ["producto", 100, 120]]);

  const cambios = a.lugares.map((l) => ({ tipo: l.tipo, id: l.id, de: l.cantidad, a: l.sugerida }));
  const viejo = await admin.post("/api/inventario", { accion: "receta.ajustar", insumoId: queso, cambios: [cambios[0], { ...cambios[1], de: 99 }] });
  assert.equal(viejo.status, 409, "la receta cambió mientras tanto");
  let e = await accion({ accion: "receta.ajustar", insumoId: queso, cambios });
  assert.equal(e.preparaciones.find((p) => p.id === mezcla).items[0].cantidad, 600, "y el intento fallido no dejó nada a medias");
  assert.equal(e.productos.find((p) => p.productoId === A.id).items[0].cantidad, 120);

  // Aceptado: no vuelve a sugerir lo mismo con los conteos de la receta vieja.
  assert.equal((await de(queso)).estado, "conteos");
  const hay = async () => (await admin.get("/api/inventario")).j.estado.insumos.find((i) => i.id === queso).stock;
  await contar(queso, await hay());
  await vender(A, 5);
  await contar(queso, await hay());
  assert.equal((await de(queso)).estado, "cuadra");
  await accion({ accion: "receta.guardar", productoId: A.id, items: [], preparaciones: [] });
});

test("no sugiere si varía, si es demasiado o si va por piezas; guardar sin cambios no reinicia", async () => {
  const [varia, mucho, pan] = [await nuevo("Varía ajuste"), await nuevo("Mucho ajuste"), await nuevo("Pan ajuste", "pieza")];
  const receta = { accion: "receta.guardar", productoId: B.id, items: [{ insumoId: varia, cantidad: 100 }, { insumoId: mucho, cantidad: 10 }, { insumoId: pan, cantidad: 1 }] };
  await accion(receta);
  for (const i of [varia, mucho, pan]) await contar(i, 5000);
  await vender(B, 10);
  await contar(varia, 3800); // 200 de más
  await contar(mucho, 4000); // 1000 en vez de 100
  await contar(pan, 4988); // 12 en vez de 10
  await accion(receta);
  assert.equal((await de(varia)).estado, "ajustar", "con un periodo parece la receta");
  await vender(B, 10);
  await contar(varia, 3100); // ahora 300 de menos
  assert.deepEqual([(await de(varia)).estado, (await de(varia)).periodos], ["varia", 2]);
  assert.equal((await de(mucho)).estado, "revisar");
  assert.equal((await de(pan)).estado, "piezas");
  await accion({ accion: "receta.guardar", productoId: B.id, items: [] });
});

test("dice qué se vendió sin receta y sólo lo ve Admin", async () => {
  const sin = menu.sencillos[11];
  const x = await nuevo("Otro ajuste");
  await accion({ accion: "receta.guardar", productoId: A.id, items: [{ insumoId: x, cantidad: 10 }] });
  await contar(x, 100);
  await vender(sin, 3);
  await contar(x, 100);
  assert.ok((await todo()).sinReceta.find((p) => p.nombre === sin.nombre)?.piezas >= 3);
  assert.equal((await mesero.get("/api/inventario?ajustes=1")).status, 403);
  await accion({ accion: "receta.guardar", productoId: A.id, items: [] });
});
