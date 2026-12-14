// Ayudas para las pruebas de pruebas/*.test.mjs. Las corre `npm run probar`, que levanta un
// servidor con una base nueva y estos empleados.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const URL_BASE = process.env.PRUEBA_URL ?? "http://127.0.0.1:3299";
const PINES = { "Admin Prueba": "999999", "Caja Prueba": "567856", "Mesero Prueba": "123412" };

export const uuid = () => crypto.randomUUID();

/** Un cliente con la sesión de un empleado de prueba: `get(ruta)` y `post(ruta, cuerpo)` → { status, j }. */
export async function entrar(nombre, base = URL_BASE) {
  const { empleados } = await (await fetch(`${base}/api/empleados`)).json();
  const e = empleados.find((x) => x.nombre === nombre);
  if (!e) throw new Error(`no existe el empleado de prueba ${nombre}`);
  const r = await iniciarSesion(e.id, PINES[nombre], base);
  if (r.status !== 200) throw new Error(`no pudo entrar ${nombre}: ${r.status}`);
  return { empleado: e, ...r.cliente };
}

/** POST /api/sesion tal cual: { status, j, cliente } (cliente sólo sirve si status es 200). */
export async function iniciarSesion(empleadoId, pin, base = URL_BASE) {
  const r = await fetch(`${base}/api/sesion`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ empleadoId, pin }),
  });
  const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { status: r.status, j: await r.json().catch(() => ({})), cliente: clienteCon(cookie, base) };
}

/** Peticiones con una cookie dada (o ninguna): get, post, del y pedir(ruta, init) → { status, j }. */
export function clienteCon(cookie = "", base = URL_BASE) {
  const pedir = async (ruta, init = {}) => {
    const res = await fetch(`${base}${ruta}`, {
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
export async function abrirBase(ruta = process.env.DB_PATH) {
  const { default: Database } = await import("better-sqlite3");
  const base = new Database(ruta);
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
export async function catalogo(base = URL_BASE) {
  const [menu, { mesas }] = await Promise.all(["/api/menu", "/api/mesas"].map((r) => fetch(`${base}${r}`).then((x) => x.json())));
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

/** Escucha /api/eventos (pide sesión: `cliente` de entrar()/clienteCon()). */
export async function escucharEventos(cliente) {
  const ctl = new AbortController();
  const r = await fetch(`${URL_BASE}/api/eventos`, { signal: ctl.signal, headers: { cookie: cliente.cookie } });
  if (r.status !== 200) throw new Error(`/api/eventos respondió ${r.status}`);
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

// ---------- Un servidor propio, para pruebas que lo apagan de golpe ----------

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

/** Un puerto libre de esta máquina. */
export function puertoLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/**
 * Levanta otro `next start` (usa la compilación que dejó `npm run probar`) con su propia base,
 * los mismos empleados de prueba y el menú. `matar()` lo apaga de golpe (SIGKILL, como un apagón
 * del proceso) y `arrancar()` lo vuelve a levantar sobre la misma base.
 */
export async function servidorPropio(env = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "comandas-propio-"));
  const puerto = await puertoLibre();
  const entorno = {
    ...process.env,
    DB_PATH: path.join(tmp, "comandas.db"),
    RESPALDO_DIR: path.join(tmp, "respaldos"),
    RESPALDO_COPIA: "",
    PRINTER_URL: "",
    PRINTER_CAJA_URL: "", // si no, un .env.production con la de verdad se colaría aquí
    PORT: String(puerto),
    ...env,
  };
  const correr = (...a) =>
    new Promise((resolve, reject) => {
      const p = spawn(process.execPath, a, { env: entorno, cwd: RAIZ, stdio: "ignore" });
      p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`${a.join(" ")} terminó con ${c}`))));
    });
  await correr("scripts/empleados.mjs", "agregar", "admin", PINES["Admin Prueba"], "Admin", "Prueba");
  await correr("scripts/empleados.mjs", "agregar", "caja", PINES["Caja Prueba"], "Caja", "Prueba");
  await correr("scripts/empleados.mjs", "agregar", "mesero", PINES["Mesero Prueba"], "Mesero", "Prueba");
  await correr("scripts/menu.mjs", "cargar", "scripts/menu-rustico.json");

  const url = `http://127.0.0.1:${puerto}`;
  const log = path.join(tmp, "servidor.log");
  let proceso = null;
  const vivo = () => fetch(`${url}/api/salud`).then((r) => r.ok, () => false);

  async function arrancar() {
    const salida = fs.openSync(log, "a");
    // detached: su propio grupo de procesos, para matarlo entero.
    proceso = spawn(path.join(RAIZ, "node_modules", ".bin", "next"), ["start", "-p", String(puerto)], {
      env: entorno,
      cwd: RAIZ,
      stdio: ["ignore", salida, salida],
      detached: true,
    });
    await esperar(vivo, 20_000, `que arranque el servidor propio (log: ${log})`);
  }
  async function matar() {
    if (!proceso) return;
    const p = proceso;
    proceso = null;
    const salio = new Promise((r) => p.once("exit", r));
    try {
      process.kill(-p.pid, "SIGKILL");
    } catch {
      // ya no estaba
    }
    await salio;
    await esperar(async () => !(await vivo()), 5000, "que se apague el servidor propio");
  }
  async function cerrar() {
    await matar();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  await arrancar();
  return { url, dbPath: entorno.DB_PATH, log, arrancar, matar, cerrar };
}

// ---------- Impresora de mentira controlada por la prueba ----------

/**
 * Impresora ESC/POS en un puerto libre. `papel`: "ok" | "poco" | "sin"; con `colgada = true` acepta la
 * conexión pero no contesta la pregunta del papel (la app espera y queda a media impresión).
 * `trabajos`: lo que llegó, en orden, como texto latin1 (los acentos salen raros, el ASCII se lee bien).
 */
export async function impresoraDePrueba() {
  const puerto = await puertoLibre();
  const ESTADO = { ok: 0x12, poco: 0x1e, sin: 0x72 };
  const imp = { puerto, url: `tcp://127.0.0.1:${puerto}`, papel: "ok", colgada: false, trabajos: [] };
  const conexiones = new Set();
  const servidor = net.createServer((s) => {
    conexiones.add(s);
    const trozos = [];
    s.on("data", (d) => {
      if (!trozos.length && d.length === 3 && d[0] === 0x10 && d[1] === 0x04) {
        if (!imp.colgada) s.end(Buffer.from([ESTADO[imp.papel]]));
        return;
      }
      trozos.push(d);
    });
    s.on("error", () => {});
    s.on("close", () => {
      conexiones.delete(s);
      if (trozos.length && imp.papel !== "sin") imp.trabajos.push(Buffer.concat(trozos).toString("latin1"));
    });
  });
  imp.prender = () => new Promise((r) => servidor.listen(puerto, "127.0.0.1", r));
  imp.apagar = () =>
    new Promise((r) => {
      for (const s of conexiones) s.destroy();
      servidor.close(() => r());
    });
  await imp.prender();
  return imp;
}
