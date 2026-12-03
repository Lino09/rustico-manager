// Entrar con PIN, bloqueo por intentos, sesiones, permisos por puesto y defensa contra otras páginas.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { accionAdmin, clienteCon, entrar, iniciarSesion, URL_BASE } from "./ayuda.mjs";

let admin;
before(async () => {
  admin = await entrar("Admin Prueba");
});

/** Da de alta un empleado y devuelve su id. */
async function alta(nombre, rol, pin) {
  const estado = await accionAdmin(admin, { accion: "empleado.guardar", nombre, rol, pin });
  return estado.empleados.find((e) => e.nombre === nombre && e.activo).id;
}
const empleadoAdmin = async (id) => (await admin.get("/api/admin")).j.estado.empleados.find((e) => e.id === id);

test("la lista de la pantalla de entrada sólo trae nombre y puesto, nunca el PIN", async () => {
  const { empleados } = await (await fetch(`${URL_BASE}/api/empleados`)).json();
  assert.ok(empleados.length >= 3);
  for (const e of empleados) assert.deepEqual(Object.keys(e).sort(), ["id", "nombre", "rol"]);
});

test("la cookie de sesión no la lee JavaScript ni viaja desde otros sitios", async () => {
  const id = await alta("Cookie Prueba", "mesero", "2468");
  const r = await fetch(`${URL_BASE}/api/sesion`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ empleadoId: id, pin: "2468" }),
  });
  assert.equal(r.status, 200);
  const cookie = r.headers.getSetCookie().find((c) => c.startsWith("comandas_sesion="));
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
});

test("PIN equivocado: avisa cuántos intentos quedan y al quinto bloquea, aunque luego pongan el bueno", async () => {
  const id = await alta("Bloqueo Prueba", "mesero", "1357");
  let r = await iniciarSesion(id, "0000");
  assert.equal(r.status, 401);
  assert.match(r.j.error, /4 intento/);
  for (let i = 0; i < 3; i++) assert.equal((await iniciarSesion(id, "0000")).status, 401);
  r = await iniciarSesion(id, "0000");
  assert.equal(r.status, 429, "quinto intento: bloqueado");
  r = await iniciarSesion(id, "1357");
  assert.equal(r.status, 429, "bloqueado aunque el PIN sea correcto");
  assert.match(r.j.error, /Espera \d+ min/);
  assert.equal((await empleadoAdmin(id)).bloqueado, true, "admin lo ve bloqueado");

  // Admin le pone un PIN nuevo: se desbloquea, el viejo deja de servir.
  await accionAdmin(admin, { accion: "empleado.guardar", id, nombre: "Bloqueo Prueba", rol: "mesero", pin: "8642" });
  assert.equal((await empleadoAdmin(id)).bloqueado, false);
  assert.equal((await iniciarSesion(id, "1357")).status, 401);
  assert.equal((await iniciarSesion(id, "8642")).status, 200);
});

test("un acierto reinicia la cuenta de intentos fallidos", async () => {
  const id = await alta("Reinicio Prueba", "mesero", "1122");
  for (let i = 0; i < 4; i++) await iniciarSesion(id, "9999");
  assert.equal((await iniciarSesion(id, "1122")).status, 200);
  const r = await iniciarSesion(id, "9999");
  assert.match(r.j.error, /4 intento/, "empieza de nuevo en 5");
});

test("salir cierra la sesión: la cookie vieja ya no sirve", async () => {
  const id = await alta("Salir Prueba", "caja", "3344");
  const { cliente } = await iniciarSesion(id, "3344");
  assert.equal((await cliente.get("/api/sesion")).j.empleado.id, id);
  assert.equal((await cliente.get("/api/caja")).status, 200);
  assert.equal((await cliente.del("/api/sesion")).status, 200);
  assert.equal((await cliente.get("/api/sesion")).status, 401);
  assert.equal((await cliente.get("/api/caja")).status, 401);
});

test("cambiarle el PIN o el puesto a alguien le cierra las sesiones que tenga abiertas", async () => {
  const id = await alta("Cambio Prueba", "caja", "5566");
  const a = (await iniciarSesion(id, "5566")).cliente;
  await accionAdmin(admin, { accion: "empleado.guardar", id, nombre: "Cambio Prueba", rol: "caja", pin: "6655" });
  assert.equal((await a.get("/api/sesion")).status, 401, "PIN nuevo");

  const b = (await iniciarSesion(id, "6655")).cliente;
  await accionAdmin(admin, { accion: "empleado.guardar", id, nombre: "Cambio Prueba", rol: "mesero" });
  assert.equal((await b.get("/api/sesion")).status, 401, "puesto nuevo");

  const c = (await iniciarSesion(id, "6655")).cliente;
  await accionAdmin(admin, { accion: "empleado.guardar", id, nombre: "Cambio Prueba Renombrado", rol: "mesero" });
  assert.equal((await c.get("/api/sesion")).status, 200, "sólo cambiar el nombre no la cierra");
});

test("dar de baja: no puede entrar, su sesión deja de valer y desaparece de la lista", async () => {
  const id = await alta("Baja Prueba", "mesero", "7788");
  const { cliente } = await iniciarSesion(id, "7788");
  await accionAdmin(admin, { accion: "empleado.activo", id, activo: false });
  assert.equal((await cliente.get("/api/sesion")).status, 401);
  assert.equal((await iniciarSesion(id, "7788")).status, 401);
  const { empleados } = await (await fetch(`${URL_BASE}/api/empleados`)).json();
  assert.ok(!empleados.some((e) => e.id === id));

  // Otro empleado activo ya puede usar ese nombre; dos activos con el mismo, no.
  await alta("Baja Prueba", "mesero", "7789");
  const r = await admin.post("/api/admin", { accion: "empleado.guardar", nombre: "Baja Prueba", rol: "caja", pin: "7790" });
  assert.equal(r.status, 409);
  assert.match(r.j.error, /Ya hay un empleado activo con ese nombre/);
});

test("siempre queda al menos un administrador, y nadie se da de baja a sí mismo", async () => {
  const yo = admin.empleado;
  let r = await admin.post("/api/admin", { accion: "empleado.guardar", id: yo.id, nombre: yo.nombre, rol: "caja" });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /al menos un administrador/);
  r = await admin.post("/api/admin", { accion: "empleado.activo", id: yo.id, activo: false });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /a ti mismo/);
  assert.equal((await admin.get("/api/sesion")).j.empleado.rol, "admin", "sigue igual");
});

test("alta de empleado: hace falta un PIN de 4 a 6 dígitos", async () => {
  let r = await admin.post("/api/admin", { accion: "empleado.guardar", nombre: "Sin PIN Prueba", rol: "mesero" });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /Falta el PIN/);
  r = await admin.post("/api/admin", { accion: "empleado.guardar", nombre: "PIN Corto Prueba", rol: "mesero", pin: "12" });
  assert.equal(r.status, 400);
  assert.match(r.j.error, /4 a 6 dígitos/);
});

test("cada puesto sólo entra a lo suyo", async () => {
  const mesero = await entrar("Mesero Prueba");
  const caja = await entrar("Caja Prueba");
  const cocinaId = await alta("Cocina Prueba", "cocina", "4321");
  const cocina = (await iniciarSesion(cocinaId, "4321")).cliente;
  const anonimo = clienteCon();

  // Sin sesión: nada que escriba ni lo privado.
  for (const ruta of ["/api/caja", "/api/admin", "/api/reportes?periodo=hoy", "/api/inventario", "/api/cuentas"]) {
    assert.equal((await anonimo.get(ruta)).status, 401, `sin sesión ${ruta}`);
  }
  assert.equal((await anonimo.post("/api/comandas", {})).status, 401);

  // Mesero: no cobra, no administra, no ve reportes ni inventario.
  for (const ruta of ["/api/caja", "/api/admin", "/api/reportes?periodo=hoy", "/api/inventario"]) {
    assert.equal((await mesero.get(ruta)).status, 403, `mesero ${ruta}`);
  }
  // Caja: cobra, pero no administra.
  assert.equal((await caja.get("/api/caja")).status, 200);
  for (const ruta of ["/api/admin", "/api/reportes?periodo=hoy", "/api/inventario"]) {
    assert.equal((await caja.get(ruta)).status, 403, `caja ${ruta}`);
  }
  // Cocina: no toma pedidos ni cobra.
  const menu = await (await fetch(`${URL_BASE}/api/menu`)).json();
  const { mesas } = await (await fetch(`${URL_BASE}/api/mesas`)).json();
  const sencillo = menu.productos.find((p) => !p.agotado && p.grupos.length === 0);
  const r = await cocina.post("/api/comandas", {
    envioId: crypto.randomUUID(),
    mesaId: mesas[0].id,
    lineas: [{ productoId: sencillo.id, cantidad: 1 }],
  });
  assert.equal(r.status, 403);
  assert.equal((await cocina.get("/api/caja")).status, 403);
  assert.equal((await cocina.post("/api/cuentas", { envioId: crypto.randomUUID(), accion: "traspaso.mesa", cuentaId: 1, mesaId: 1 })).status, 403);
});

test("peticiones de otra página: se rechazan si no son JSON o vienen de otro origen", async () => {
  const cuerpo = JSON.stringify({ empleadoId: admin.empleado.id, pin: "9999" });
  let r = await fetch(`${URL_BASE}/api/sesion`, { method: "POST", headers: { "content-type": "text/plain" }, body: cuerpo });
  assert.equal(r.status, 415, "un formulario de otro sitio no puede mandar JSON");
  r = await fetch(`${URL_BASE}/api/sesion`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://otro-sitio.example" },
    body: cuerpo,
  });
  assert.equal(r.status, 403);
  r = await fetch(`${URL_BASE}/api/sesion`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: URL_BASE },
    body: cuerpo,
  });
  assert.equal(r.status, 200, "desde la misma app sí");

  // Lo mismo en las rutas que escriben, aunque haya sesión.
  r = await fetch(`${URL_BASE}/api/admin`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://otro-sitio.example", cookie: admin.cookie },
    body: JSON.stringify({ accion: "mesa.guardar", nombre: "Mesa Intrusa" }),
  });
  assert.equal(r.status, 403);
  const { mesas } = await (await fetch(`${URL_BASE}/api/mesas`)).json();
  assert.ok(!mesas.some((m) => m.nombre === "Mesa Intrusa"));
});
