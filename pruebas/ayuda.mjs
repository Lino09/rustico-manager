// Ayudas para las pruebas de pruebas/*.test.mjs. Las corre `npm run probar`, que levanta un
// servidor con una base nueva y estos empleados.
import crypto from "node:crypto";

export const URL_BASE = process.env.PRUEBA_URL ?? "http://127.0.0.1:3299";
const PINES = { "Admin Prueba": "9999", "Caja Prueba": "5678", "Mesero Prueba": "1234" };

export const uuid = () => crypto.randomUUID();

/** Un cliente con la sesión de un empleado de prueba: `get(ruta)` y `post(ruta, cuerpo)` → { status, j }. */
export async function entrar(nombre) {
  const { empleados } = await (await fetch(`${URL_BASE}/api/empleados`)).json();
  const e = empleados.find((x) => x.nombre === nombre);
  if (!e) throw new Error(`no existe el empleado de prueba ${nombre}`);
  const r = await iniciarSesion(e.id, PINES[nombre]);
  if (r.status !== 200) throw new Error(`no pudo entrar ${nombre}: ${r.status}`);
  return { empleado: e, ...r.cliente };
}

/** POST /api/sesion tal cual: { status, j, cliente } (cliente sólo sirve si status es 200). */
export async function iniciarSesion(empleadoId, pin) {
  const r = await fetch(`${URL_BASE}/api/sesion`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ empleadoId, pin }),
  });
  const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { status: r.status, j: await r.json().catch(() => ({})), cliente: clienteCon(cookie) };
}

/** Peticiones con una cookie dada (o ninguna): get, post, del y pedir(ruta, init) → { status, j }. */
export function clienteCon(cookie = "") {
  const pedir = async (ruta, init = {}) => {
    const res = await fetch(`${URL_BASE}${ruta}`, {
      ...init,
      headers: { ...(cookie ? { cookie } : {}), "content-type": "application/json", ...init.headers },
    });
    return { status: res.status, j: await res.json().catch(() => ({})) };
  };
  return {
    cookie,
    pedir,
    get: (ruta) => pedir(ruta),
    post: (ruta, cuerpo) => pedir(ruta, { method: "POST", body: JSON.stringify(cuerpo) }),
    del: (ruta) => pedir(ruta, { method: "DELETE", body: "{}" }),
  };
}

/** La base del servidor de prueba, para revisar lo que no se ve por la API (trabajos de impresión…). */
export async function abrirBase() {
  const { default: Database } = await import("better-sqlite3");
  const base = new Database(process.env.DB_PATH);
  base.pragma("busy_timeout = 5000");
  return base;
}

/** Acción de admin que debe salir bien; devuelve el estado de admin ya actualizado. */
export async function accionAdmin(admin, accion) {
  const r = await admin.post("/api/admin", accion);
  if (r.status !== 200) throw new Error(`${accion.accion} falló: ${r.status} ${JSON.stringify(r.j)}`);
  return r.j.estado;
}

/** Espera a que `cond()` (puede ser async) sea verdadera; falla tras `ms`. */
export async function esperar(cond, ms = 4000, que = "la condición") {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() > fin) throw new Error(`no se cumplió ${que} en ${ms} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** El menú y mesas, y un platillo sencillo (sin opciones que elegir). */
export async function catalogo() {
  const [menu, { mesas }] = await Promise.all(["/api/menu", "/api/mesas"].map((r) => fetch(`${URL_BASE}${r}`).then((x) => x.json())));
  const sencillos = menu.productos.filter((p) => !p.agotado && p.grupos.length === 0);
  return { ...menu, mesas, sencillos };
}

/** Manda una comanda y devuelve la comanda creada. */
export async function pedir(cliente, mesaId, lineas, cuenta = { tipo: "mesa" }) {
  const r = await cliente.post("/api/comandas", { envioId: uuid(), mesaId, cuenta, lineas });
  if (r.status !== 201) throw new Error(`no se creó la comanda: ${r.status} ${JSON.stringify(r.j)}`);
  return r.j.comanda;
}

/** Abre el turno de caja si no hay uno. */
export async function asegurarTurno(caja, fondoCentavos = 50_000) {
  const { j } = await caja.get("/api/caja");
  if (!j.estado.turno) {
    const r = await caja.post("/api/caja", { accion: "turno.abrir", fondoCentavos });
    if (r.status !== 200) throw new Error(`no se abrió el turno: ${JSON.stringify(r.j)}`);
  }
}

/** Escucha /api/eventos hasta que llegue un evento que cumpla `pred`. */
export async function escucharEventos() {
  const ctl = new AbortController();
  const r = await fetch(`${URL_BASE}/api/eventos`, { signal: ctl.signal });
  const lector = r.body.getReader();
  const recibidos = [];
  let resto = "";
  (async () => {
    try {
      for (;;) {
        const { value, done } = await lector.read();
        if (done) return;
        resto += new TextDecoder().decode(value);
        const partes = resto.split("\n\n");
        resto = partes.pop();
        for (const p of partes) {
          const linea = p.split("\n").find((l) => l.startsWith("data: "));
          if (linea) recibidos.push(JSON.parse(linea.slice(6)));
        }
      }
    } catch {
      // se cerró
    }
  })();
  await esperar(() => recibidos.some((e) => e.tipo === "hola"), 3000, "el hola del stream");
  return {
    esperar: (pred, que) => esperar(() => recibidos.find(pred), 3000, que),
    cerrar: () => ctl.abort(),
  };
}
