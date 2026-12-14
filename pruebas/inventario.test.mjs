// Inventario: descuento por receta y conteo físico, también durante el servicio.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { accionAdmin, catalogo, entrar, iniciarSesion, pedir } from "./ayuda.mjs";

let admin, mesero, menu, platillo, insumoId;
before(async () => {
  [admin, mesero, menu] = await Promise.all([entrar("Admin Prueba"), entrar("Mesero Prueba"), catalogo()]);
  platillo = menu.sencillos[2];
});

const accion = async (a) => {
  const r = await admin.post("/api/inventario", a);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return r.j.estado;
};
const insumo = (estado) => estado.insumos.find((i) => i.id === insumoId);
const conteo = (contado, contadoEn) => accion({ accion: "conteo", filas: [{ insumoId, contado, ...(contadoEn ? { contadoEn } : {}) }] });

test("preparación: insumo con 1 kg y una receta de 100 g", async () => {
  let e = await accion({ accion: "insumo.guardar", nombre: "Carne prueba conteo", unidad: "g", minimo: 0 });
  insumoId = e.insumos.find((i) => i.nombre === "Carne prueba conteo").id;
  await accion({ accion: "compra", insumoId, cantidad: 1000, costoTotalCentavos: 20_000 });
  e = await accion({ accion: "receta.guardar", productoId: platillo.id, items: [{ insumoId, cantidad: 100 }] });
  assert.equal(insumo(e).stock, 1000);
});

test("cada venta descuenta su receta", async () => {
  await pedir(mesero, menu.mesas[2].id, [{ productoId: platillo.id, cantidad: 1 }]);
  const { j } = await admin.get("/api/inventario");
  assert.equal(insumo(j.estado).stock, 900);
});

test("contar durante el servicio: lo vendido después de contar se descuenta solo", async () => {
  // Se cuentan 850 g (faltan 50 contra los 900 que dice el sistema)…
  const contadoEn = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 20));
  // …y antes de guardar se venden 2 más (200 g).
  await pedir(mesero, menu.mesas[2].id, [{ productoId: platillo.id, cantidad: 2 }]);
  const e = await conteo(850, contadoEn);

  assert.equal(insumo(e).stock, 650, "hay lo contado menos lo vendido después");
  const fila = e.ultimoConteo.filas.find((f) => f.insumoId === insumoId);
  assert.equal(fila.teorico, 900, "el sistema decía 900 al momento de contar");
  assert.equal(fila.contado, 850);
  assert.equal(fila.diferencia, -50, "el faltante real, no inflado por las ventas");
  assert.equal(fila.vendidoAlContar, 200);
  assert.equal(fila.valorCentavos, -1000, "50 g a $200 el kg");
});

test("sin hora de conteo (pantalla vieja), el stock queda en lo contado", async () => {
  const e = await conteo(600);
  assert.equal(insumo(e).stock, 600);
  const fila = e.ultimoConteo.filas[0];
  assert.equal(fila.diferencia, -50);
  assert.equal(fila.vendidoAlContar, 0);
});

test("una hora de conteo de hace más de 12 horas o en el futuro se ignora", async () => {
  // La venta de antes queda dentro de cualquier ventana; con la hora ignorada no se resta nada.
  let e = await conteo(600, new Date(Date.now() - 13 * 3_600_000).toISOString());
  assert.equal(insumo(e).stock, 600);
  e = await conteo(600, new Date(Date.now() + 3_600_000).toISOString());
  assert.equal(insumo(e).stock, 600);
});

test("una cancelación antes de 'listo' devuelve lo que gastó", async () => {
  const comanda = await pedir(mesero, menu.mesas[3].id, [{ productoId: platillo.id, cantidad: 1 }]);
  let { j } = await admin.get("/api/inventario");
  assert.equal(insumo(j.estado).stock, 500);
  const r = await admin.post("/api/comandas/acciones", {
    accion: "cancelar",
    envioId: crypto.randomUUID(),
    comandaId: comanda.id,
    motivo: "Prueba de devolución",
  });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  ({ j } = await admin.get("/api/inventario"));
  assert.equal(insumo(j.estado).stock, 600);
});

test("cocina sólo ve y hace el conteo, sin costos ni recetas; otros puestos no ven nada", async () => {
  const alta = await accionAdmin(admin, { accion: "empleado.guardar", nombre: "Cocina Prueba Inv", rol: "cocina", pin: "444400" });
  const id = alta.empleados.find((e) => e.nombre === "Cocina Prueba Inv" && e.activo).id;
  const { status: entroStatus, cliente: cocina } = await iniciarSesion(id, "444400");
  assert.equal(entroStatus, 200);

  const { status, j } = await cocina.get("/api/inventario");
  assert.equal(status, 200);
  assert.deepEqual(j.estado.productos, []);
  assert.deepEqual(j.estado.opciones, []);
  assert.ok(j.estado.insumos.length > 0 && j.estado.insumos.every((i) => i.costoUnitarioCentavos === null), "sin costos");

  const compra = await cocina.post("/api/inventario", { accion: "compra", insumoId, cantidad: 100, costoTotalCentavos: 1000 });
  assert.equal(compra.status, 403);
  assert.match(compra.j.error, /sólo puede capturar el conteo/);

  const conteoCocina = await cocina.post("/api/inventario", { accion: "conteo", filas: [{ insumoId, contado: 600 }] });
  assert.equal(conteoCocina.status, 200, JSON.stringify(conteoCocina.j));
  assert.deepEqual(conteoCocina.j.estado.productos, []);
  assert.equal(conteoCocina.j.estado.ultimoConteo.filas.find((f) => f.insumoId === insumoId).valorCentavos, null);

  const sinAcceso = await mesero.get("/api/inventario");
  assert.equal(sinAcceso.status, 403);
  assert.match(sinAcceso.j.error, /Sólo un administrador/);
});
