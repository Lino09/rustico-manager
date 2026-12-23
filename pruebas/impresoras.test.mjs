// Admin → Impresoras: cambiar la IP sin tocar .env.production ni reiniciar.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { after, before, test } from "node:test";
import { accionAdmin, catalogo, entrar, esperar, impresoraDePrueba, pedir, puertoLibre, servidorPropio } from "./ayuda.mjs";

let a, b, srv, admin, mesero, menu, muerta;
const opciones = { concurrency: false };
before(async () => {
  [a, b] = await Promise.all([impresoraDePrueba(), impresoraDePrueba()]);
  muerta = `127.0.0.1:${await puertoLibre()}`;
  // .env.production apunta a una IP que ya no es: el caso de "el módem se la cambió".
  srv = await servidorPropio({ PRINTER_URL: `tcp://${muerta}` });
  [admin, mesero, menu] = await Promise.all([entrar("Admin Prueba", srv.url), entrar("Mesero Prueba", srv.url), catalogo(srv.url)]);
});
after(async () => {
  await srv?.cerrar();
  await a?.apagar();
  await b?.apagar();
});

const dir = (imp) => `127.0.0.1:${imp.puerto}`;
const salud = async () => (await fetch(`${srv.url}/api/salud`)).json();
const comandaEn = (imp, id) => imp.trabajos.filter((t) => t.includes(`Comanda #${id} `)).length;
const cuentasEn = (imp) => imp.trabajos.filter((t) => /Cuenta #\d+ /.test(t)).length;
const nueva = (mesa) => pedir(mesero, menu.mesas[mesa].id, [{ productoId: menu.sencillos[0].id, cantidad: 1 }]);
const guardar = (cocina, caja = null) => accionAdmin(admin, { accion: "impresoras.guardar", cocina, caja });

test("empieza con lo de .env.production", opciones, async () => {
  const { impresoras } = (await admin.get("/api/admin")).j.estado;
  assert.deepEqual(impresoras, { cocina: muerta, caja: null, guardadasEnAdmin: false });
});

test("imprimir prueba saca papel en esa IP sin guardar nada; si no contesta, lo dice", opciones, async () => {
  const r = await admin.post("/api/admin/impresora", { cual: "cocina", direccion: dir(a) });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  await esperar(() => a.trabajos.some((t) => t.includes("PRUEBA") && t.includes("Impresora de cocina")), 3000, "el ticket de prueba");
  assert.equal((await admin.get("/api/admin")).j.estado.impresoras.cocina, muerta);

  const mala = await admin.post("/api/admin/impresora", { cual: "cocina", direccion: muerta });
  assert.equal(mala.status, 502);
  assert.match(mala.j.error, /apagada o desconectada/);
});

test("sólo un admin puede probar o cambiar impresoras", opciones, async () => {
  assert.equal((await mesero.post("/api/admin/impresora", { cual: "cocina", direccion: dir(a) })).status, 403);
  assert.equal((await mesero.post("/api/admin", { accion: "impresoras.guardar", cocina: dir(a), caja: null })).status, 403);
  assert.equal((await fetch(`${srv.url}/api/admin/impresora`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
});

test("una IP mal escrita no se guarda", opciones, async () => {
  for (const cocina of ["192.168.1", "192.168.1.600", "192.168.1.60:99999", "http://192.168.1.60", "1.2.3.4 5", "", "."]) {
    const r = await admin.post("/api/admin", { accion: "impresoras.guardar", cocina, caja: null });
    assert.equal(r.status, 400, `"${cocina}" → ${r.status}`);
    assert.match(r.j.error, /IP/);
  }
  assert.equal((await admin.post("/api/admin", { accion: "impresoras.guardar", cocina: dir(a), caja: "x y" })).status, 400);
  assert.equal((await admin.get("/api/admin")).j.estado.impresoras.guardadasEnAdmin, false);
});

test("al corregir la IP, la comanda atorada sale en seguida y una sola vez, sin reiniciar", opciones, async () => {
  const c = await nueva(0);
  await esperar(async () => !(await salud()).impresora.ok, 5000, "que falle la IP vieja");
  const estado = await guardar(dir(a));
  assert.deepEqual(estado.impresoras, { cocina: dir(a), caja: null, guardadasEnAdmin: true });
  await esperar(() => comandaEn(a, c.id) === 1, 3000, "la comanda atorada");
  await esperar(async () => (await salud()).impresora.ok, 3000, "que se quite el aviso");
  assert.equal(comandaEn(a, c.id), 1);
});

test("agregar la de caja manda ahí las cuentas; quitarla las regresa a cocina, con lo pendiente", opciones, async () => {
  let estado = await guardar(dir(a), dir(b));
  assert.equal(estado.impresoras.caja, dir(b));
  const c = await nueva(1);
  let r = await mesero.post("/api/cuentas", { accion: "imprimir", cuentaId: c.cuentaId });
  assert.equal(r.j.enCaja, true);
  await esperar(() => cuentasEn(b) === 1 && comandaEn(a, c.id) === 1, 5000, "cuenta en caja y comanda en cocina");
  assert.equal(cuentasEn(a), 0);

  // Se descompone la de caja con una cuenta esperando: al quitarla, sale en cocina.
  await b.apagar();
  assert.equal((await mesero.post("/api/cuentas", { accion: "imprimir", cuentaId: c.cuentaId })).status, 200);
  await esperar(async () => !(await salud()).impresoraCaja.ok, 5000, "que se note la de caja apagada");
  estado = await guardar(dir(a), null);
  assert.equal(estado.impresoras.caja, null);
  await esperar(() => cuentasEn(a) === 1, 3000, "la cuenta pendiente en cocina");
  assert.equal((await salud()).impresoraCaja, null);
  r = await mesero.post("/api/cuentas", { accion: "imprimir", cuentaId: c.cuentaId });
  assert.equal(r.j.enCaja, false);
  await esperar(() => cuentasEn(a) === 2, 3000, "la siguiente cuenta en cocina");
  await b.prender();
});

test("cambiar la IP a media impresión no pierde el ticket", opciones, async () => {
  a.colgada = true;
  const c = await nueva(2);
  await new Promise((s) => setTimeout(s, 300)); // ya está preguntándole a `a`
  await guardar(dir(b));
  const d = await nueva(3);
  await esperar(() => comandaEn(a, c.id) + comandaEn(b, c.id) >= 1 && comandaEn(b, d.id) === 1, 12_000, "las dos comandas");
  assert.equal(comandaEn(a, c.id) + comandaEn(b, c.id), 1, "una sola vez");
  a.colgada = false;
});

test("la misma impresora en las dos cuenta como una", opciones, async () => {
  assert.equal((await guardar(dir(b), `tcp://${dir(b)}/`)).impresoras.caja, null);
});

test("lo guardado sobrevive un reinicio y npm run revisar lo usa", opciones, async () => {
  await srv.matar();
  await srv.arrancar();
  const c = await nueva(4);
  await esperar(() => comandaEn(b, c.id) === 1, 5000, "la comanda en la guardada");
  // Sin spawnSync: congelaría la impresora de mentira, que vive en este proceso.
  const env = { ...process.env, DB_PATH: srv.dbPath, PORT: new URL(srv.url).port, PRINTER_URL: `tcp://${muerta}`, PRINTER_CAJA_URL: "" };
  const salida = await new Promise((listo) =>
    execFile(process.execPath, [path.join(import.meta.dirname, "..", "scripts", "revisar.mjs")], { env, timeout: 60_000 }, (_error, stdout) => listo(stdout)),
  );
  assert.match(salida, new RegExp(`✔ La impresora de cocina \\(y caja\\) responde y tiene papel \\(tcp://${dir(b)}\\)`));
});
