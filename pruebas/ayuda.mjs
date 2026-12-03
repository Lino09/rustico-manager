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
  const r = await fetch(`${URL_BASE}/api/sesion`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ empleadoId: e.id, pin: PINES[nombre] }),
  });
  if (!r.ok) throw new Error(`no pudo entrar ${nombre}: ${r.status}`);
  const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const pedir = async (ruta, init = {}) => {
    const res = await fetch(`${URL_BASE}${ruta}`, { ...init, headers: { cookie, "content-type": "application/json", ...init.headers } });
    return { status: res.status, j: await res.json().catch(() => ({})) };
  };
  return {
    empleado: e,
    get: (ruta) => pedir(ruta),
    post: (ruta, cuerpo) => pedir(ruta, { method: "POST", body: JSON.stringify(cuerpo) }),
  };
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
