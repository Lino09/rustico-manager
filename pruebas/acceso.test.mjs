// Entrar con PIN, bloqueo por intentos (hasta que un admin desbloquee), sesiones, permisos por puesto y defensa contra otras páginas.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { execFileSync } from "node:child_process";
import { abrirBase, accionAdmin, clienteCon, entrar, escucharEventos, iniciarSesion, URL_BASE } from "./ayuda.mjs";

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
  const id = await alta("Cookie Prueba", "mesero", "246824");
  const r = await fetch(`${URL_BASE}/api/sesion`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ empleadoId: id, pin: "246824" }),
  });
  assert.equal(r.status, 200);
  const cookie = r.headers.getSetCookie().find((c) => c.startsWith("comandas_sesion="));
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
});

test("PIN equivocado: avisa cuántos intentos quedan y al quinto bloquea la cuenta, aunque luego pongan el bueno", async () => {
  const id = await alta("Bloqueo Prueba", "mesero", "135713");
  const otraVez = await iniciarSesion(id, "135713"); // una sesión abierta antes del bloqueo
  const oyente = await escucharEventos(admin);
  let r = await iniciarSesion(id, "000000");
  assert.equal(r.status, 401);
  assert.match(r.j.error, /4 intento/);
  for (let i = 0; i < 3; i++) assert.equal((await iniciarSesion(id, "000000")).status, 401);
  r = await iniciarSesion(id, "000000");
  assert.equal(r.status, 429, "quinto intento: bloqueado");
  await oyente.esperar((e) => e.tipo === "empleados", "el aviso para la pantalla de admin");
  oyente.cerrar();
  r = await iniciarSesion(id, "135713");
  assert.equal(r.status, 429, "bloqueado aunque el PIN sea correcto");
  assert.match(r.j.error, /administrador que la desbloquee/);
  assert.equal((await empleadoAdmin(id)).bloqueado, true, "admin lo ve bloqueado");

  // No se desbloquea con el tiempo: queda así hasta que alguien lo quite.
  const base = await abrirBase();
  assert.match(base.prepare("SELECT bloqueado_hasta FROM empleados WHERE id = ?").get(id).bloqueado_hasta, /^9999-/);
  base.close();

  // Quien ya estaba dentro sigue trabajando: se bloquea entrar, no la sesión.
  assert.equal((await otraVez.cliente.get("/api/comandas")).status, 200);

  // Admin le pone un PIN nuevo: se desbloquea, el viejo deja de servir.
  await accionAdmin(admin, { accion: "empleado.guardar", id, nombre: "Bloqueo Prueba", rol: "mesero", pin: "864286" });
  assert.equal((await empleadoAdmin(id)).bloqueado, false);
  assert.equal((await iniciarSesion(id, "135713")).status, 401);
  assert.equal((await iniciarSesion(id, "864286")).status, 200);
});

test("desbloquear: sólo un administrador, y el PIN de siempre vuelve a servir", async () => {
  const id = await alta("Desbloqueo Prueba", "caja", "246813");
  for (let i = 0; i < 5; i++) await iniciarSesion(id, "000000");
  assert.equal((await iniciarSesion(id, "246813")).status, 429);

  const caja = await entrar("Caja Prueba");
  assert.equal((await caja.post("/api/admin", { accion: "empleado.desbloquear", id })).status, 403, "caja no puede");
  assert.equal((await clienteCon().post("/api/admin", { accion: "empleado.desbloquear", id })).status, 401, "sin sesión tampoco");
  assert.equal((await empleadoAdmin(id)).bloqueado, true);

  await accionAdmin(admin, { accion: "empleado.desbloquear", id });
  assert.equal((await empleadoAdmin(id)).bloqueado, false);
  assert.equal((await iniciarSesion(id, "246813")).status, 200);
  assert.match((await iniciarSesion(id, "000000")).j.error, /4 intento/, "la cuenta de intentos empieza de cero");
});

test("rescate en la laptop: el comando desbloquea sin entrar a la app (por si se bloquean todos los administradores)", async () => {
  const id = await alta("Rescate Prueba", "mesero", "975319");
  for (let i = 0; i < 5; i++) await iniciarSesion(id, "000000");
  assert.equal((await iniciarSesion(id, "975319")).status, 429);
  const salida = execFileSync(process.execPath, ["scripts/empleados.mjs", "desbloquear", String(id)], { encoding: "utf8", env: process.env });
  assert.match(salida, /desbloqueado/);
  assert.equal((await iniciarSesion(id, "975319")).status, 200);
  assert.throws(() => execFileSync(process.execPath, ["scripts/empleados.mjs", "desbloquear", "999999"], { stdio: "pipe", env: process.env }), "un número que no existe falla");
});

test("un acierto reinicia la cuenta de intentos fallidos", async () => {
  const id = await alta("Reinicio Prueba", "mesero", "112211");
  for (let i = 0; i < 4; i++) await iniciarSesion(id, "999999");
  assert.equal((await iniciarSesion(id, "112211")).status, 200);
  const r = await iniciarSesion(id, "999999");
  assert.match(r.j.error, /4 intento/, "empieza de nuevo en 5");
});

test("salir cierra la sesión: la cookie vieja ya no sirve", async () => {
  const id = await alta("Salir Prueba", "caja", "334433");
  const { cliente } = await iniciarSesion(id, "334433");
  assert.equal((await cliente.get("/api/sesion")).j.empleado.id, id);
  assert.equal((await cliente.get("/api/caja")).status, 200);
  assert.equal((await cliente.del("/api/sesion")).status, 200);
  assert.equal((await cliente.get("/api/sesion")).status, 401);
  assert.equal((await cliente.get("/api/caja")).status, 401);
});

test("cambiarle el PIN o el puesto a alguien le cierra las sesiones que tenga abiertas", async () => {
  const id = await alta("Cambio Prueba", "caja", "556655");
  const a = (await iniciarSesion(id, "556655")).cliente;
  await accionAdmin(admin, { accion: "empleado.guardar", id, nombre: "Cambio Prueba", rol: "caja", pin: "665566" });
  assert.equal((await a.get("/api/sesion")).status, 401, "PIN nuevo");

  const b = (await iniciarSesion(id, "665566")).cliente;
  await accionAdmin(admin, { accion: "empleado.guardar", id, nombre: "Cambio Prueba", rol: "mesero" });
  assert.equal((await b.get("/api/sesion")).status, 401, "puesto nuevo");

  const c = (await iniciarSesion(id, "665566")).cliente;
  await accionAdmin(admin, { accion: "empleado.guardar", id, nombre: "Cambio Prueba Renombrado", rol: "mesero" });
  assert.equal((await c.get("/api/sesion")).status, 200, "sólo cambiar el nombre no la cierra");
});

test("dar de baja: no puede entrar, su sesión deja de valer y desaparece de la lista", async () => {
  const id = await alta("Baja Prueba", "mesero", "778877");
  const { cliente } = await iniciarSesion(id, "778877");
  await accionAdmin(admin, { accion: "empleado.activo", id, activo: false });
  assert.equal((await cliente.get("/api/sesion")).status, 401);
  assert.equal((await iniciarSesion(id, "778877")).status, 401);
  const { empleados } = await (await fetch(`${URL_BASE}/api/empleados`)).json();
  assert.ok(!empleados.some((e) => e.id === id));

  // Otro empleado activo ya puede usar ese nombre; dos activos con el mismo, no.
  await alta("Baja Prueba", "mesero", "778977");
  const r = await admin.post("/api/admin", { accion: "empleado.guardar", nombre: "Baja Prueba", rol: "caja", pin: "779077" });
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

test("alta de empleado: hace falta un PIN de 6 dígitos", async () => {
  let r = await admin.post("/api/admin", { accion: "empleado.guardar", nombre: "Sin PIN Prueba", rol: "mesero" });
  assert.equal(r.status, 422);
  assert.match(r.j.error, /Falta el PIN/);
  r = await admin.post("/api/admin", { accion: "empleado.guardar", nombre: "PIN Corto Prueba", rol: "mesero", pin: "12" });
  assert.equal(r.status, 400);
  assert.match(r.j.error, /6 dígitos/);
  r = await admin.post("/api/admin", { accion: "empleado.guardar", nombre: "PIN Viejo Prueba", rol: "mesero", pin: "1234" });
  assert.equal(r.status, 400, "los de 4 ya no se aceptan para PIN nuevos");
});

test("cada puesto sólo entra a lo suyo", async () => {
  const mesero = await entrar("Mesero Prueba");
  const caja = await entrar("Caja Prueba");
  const cocinaId = await alta("Cocina Prueba", "cocina", "432143");
  const cocina = (await iniciarSesion(cocinaId, "432143")).cliente;
  const anonimo = clienteCon();

  // Sin sesión: nada que escriba ni lo privado.
  for (const ruta of ["/api/caja", "/api/admin", "/api/reportes?periodo=hoy", "/api/inventario", "/api/cuentas", "/api/comandas", "/api/eventos"]) {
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
  const cuerpo = JSON.stringify({ empleadoId: admin.empleado.id, pin: "999999" });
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

test("el canal en vivo pide sesión y se corta en cuanto la sesión termina", async () => {
  const sinSesion = await fetch(`${URL_BASE}/api/eventos`, { signal: AbortSignal.timeout(3000) });
  assert.equal(sinSesion.status, 401, "alguien en la WiFi sin PIN no ve las comandas");
  const ajena = await fetch(`${URL_BASE}/api/eventos`, { headers: { cookie: "comandas_sesion=inventada" }, signal: AbortSignal.timeout(3000) });
  assert.equal(ajena.status, 401, "ni con una cookie inventada");

  const id = await alta("Canal Prueba", "mesero", "314159");
  const { cliente } = await iniciarSesion(id, "314159");
  const oyente = await escucharEventos(cliente);
  oyente.cerrar();

  // Al salir, el stream que tenía abierto se cierra solo (se revisa cada 5 s).
  const ctl = new AbortController();
  const r = await fetch(`${URL_BASE}/api/eventos`, { headers: { cookie: cliente.cookie }, signal: ctl.signal });
  assert.equal(r.status, 200);
  const lector = r.body.getReader();
  await lector.read(); // el hola
  assert.equal((await cliente.del("/api/sesion")).status, 200);
  const fin = await Promise.race([
    (async () => {
      for (;;) if ((await lector.read()).done) return "cerrado";
    })(),
    new Promise((res) => setTimeout(() => res("sigue abierto"), 8000)),
  ]);
  ctl.abort();
  assert.equal(fin, "cerrado");
});
