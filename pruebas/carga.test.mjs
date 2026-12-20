// Con dos meses de ventas en la base, lo que se usa a cada rato tiene que seguir rápido, y los
// reportes (que leen las cuentas sin armar sus rondas) tienen que dar lo mismo que las cuentas completas.
// Sin los índices de la migración 20, caja tardaba ~0.6 s y el reporte del mes ~6 s con estos datos;
// los límites dejan mucho margen para una laptop lenta, pero no tanto como para no notar eso.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { asegurarTurno, catalogo, entrar, pedir, servidorPropio } from "./ayuda.mjs";
import { sembrar } from "./sembrar.mjs";

let srv, admin, mesero, caja, sembrado;
before(async () => {
  srv = await servidorPropio({});
  [admin, mesero, caja] = await Promise.all([entrar("Admin Prueba", srv.url), entrar("Mesero Prueba", srv.url), entrar("Caja Prueba", srv.url)]);
  sembrado = sembrar(srv.dbPath, { dias: 60, porDia: 120 });
  await asegurarTurno(caja);
  const menu = await catalogo(srv.url);
  const ps = menu.productos.filter((p) => !p.grupos.length);
  for (let i = 0; i < 12; i++) await pedir(mesero, menu.mesas[i % menu.mesas.length].id, [{ productoId: ps[i % ps.length].id, cantidad: 2 }], { tipo: "nueva", nombre: `Carga ${i}` });
});
after(async () => {
  await srv?.cerrar();
});

/** Mediana de 5 (la primera no cuenta: calienta). */
async function medir(cliente, ruta) {
  const r0 = await cliente.get(ruta);
  assert.equal(r0.status, 200, `${ruta}: ${JSON.stringify(r0.j).slice(0, 200)}`);
  const ms = [];
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    await cliente.get(ruta);
    ms.push(performance.now() - t);
  }
  return ms.sort((a, b) => a - b)[2];
}

const dia = (atras) => new Date(Date.now() - atras * 86_400_000).toISOString().slice(0, 10);

test("la base sembrada tiene volumen de verdad", () => {
  assert.ok(sembrado.cuentas >= 7_000 && sembrado.comandas >= 12_000 && sembrado.trabajos >= 19_000, JSON.stringify(sembrado));
  assert.ok(sembrado.descuentos > 400, "con descuentos de los tres tipos");
});

for (const [que, quien, ruta, limiteMs] of [
  ["cocina y mesero: comandas pendientes", "mesero", "/api/comandas", 250],
  ["cuentas abiertas", "mesero", "/api/cuentas", 250],
  ["pantalla de caja", "caja", "/api/caja", 300],
  ["reporte de hoy", "admin", "/api/reportes?periodo=hoy", 400],
  ["reporte de 30 días", "admin", `/api/reportes?desde=${dia(31)}&hasta=${dia(1)}`, 2_000],
  ["PDF de 30 días", "admin", `/api/reportes/pdf?desde=${dia(31)}&hasta=${dia(1)}`, 4_000],
  ["historial de un día", "admin", `/api/historial?fecha=${dia(20)}`, 400],
]) {
  test(`rápido con dos meses de datos: ${que}`, async () => {
    const cliente = { mesero, caja, admin }[quien];
    const ms = await medir(cliente, ruta);
    assert.ok(ms < limiteMs, `${ruta} tardó ${ms.toFixed(0)} ms (límite ${limiteMs})`);
  });
}

test("los reportes (cuentas sin rondas) dan lo mismo que las cuentas completas", async () => {
  // El historial del día usa las cuentas ligeras; el de una cuenta, la cuenta completa.
  let revisadas = 0;
  let conDescuento = 0;
  for (const atras of [5, 17, 33, 48]) {
    const { j } = await admin.get(`/api/historial?fecha=${dia(atras)}`);
    assert.ok(j.cuentas.length > 50, `el ${dia(atras)} tiene cuentas`);
    for (const ligera of j.cuentas.filter((_, i) => i % 6 === 0)) {
      const completa = (await admin.get(`/api/historial?cuenta=${ligera.id}`)).j.cuenta;
      assert.equal(ligera.aPagarCentavos, completa.aPagarCentavos, `cuenta ${ligera.id}: a pagar`);
      assert.equal(ligera.pagadoCentavos, completa.pagadoCentavos, `cuenta ${ligera.id}: pagado`);
      assert.equal(ligera.estado, completa.estado);
      revisadas++;
      if (completa.descuentoCentavos) conDescuento++;
    }
  }
  assert.ok(revisadas > 40 && conDescuento > 0, `${revisadas} revisadas, ${conDescuento} con descuento`);

  // Y el total del reporte cuadra con lo pagado en cada cuenta del periodo.
  const r = (await admin.get(`/api/reportes?desde=${dia(10)}&hasta=${dia(10)}`)).j.reporte;
  const h = (await admin.get(`/api/historial?fecha=${dia(10)}`)).j;
  const pagado = h.cuentas.reduce((s, c) => s + c.pagadoCentavos, 0);
  assert.ok(r.ventasCentavos > 0);
  assert.equal(r.ventasCentavos, pagado, "ventas del día = lo que pagaron sus cuentas");
});
