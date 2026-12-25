import "server-only";
import { z } from "zod";
import { combosConOpcionFija, combosDe, combosQueLlevan, extrasPropios, guardarCombo, type ComboAdmin } from "./combos";
import { db } from "./db";
import { hashPin, PIN_VALIDO, type Empleado, type Rol } from "./auth";
import { ErrorDeNegocio } from "./comandas";
import { NOMBRE_RESTAURANTE } from "./cuentas";
import { diaDeNegocio } from "./fechas";
import { publicar } from "./eventos";
import { ajustesTicket, guardarAjustesTicket, guardarImpresoras, guardarListas, impresorasGuardadas, MAX_MENSAJE_TICKET, type AjustesTicket } from "./ajustes";
import { configImpresoras, direccionAUrl, mismaImpresora, urlADireccion } from "./impresion/config";
import { reconfigurarImpresoras } from "./impresion/senal";
import { DIAS_DEL_MES, MAX_DIAS, MAX_EN_LISTA, MAX_FRASE } from "./temporadas";

// ---------- Lo que ve la pantalla de admin (todo, incluso lo desactivado) ----------

/** esBebida: sus platillos salen en el ticket de caja, no en el de cocina (ver impresion/cola.ts). */
/** incluye: productos que van con cada platillo de la categoría (fruta y café con el almuerzo), en $0. */
export type AdminCategoria = { id: number; nombre: string; activa: boolean; esBebida: boolean; incluye: number[] };
export type AdminProducto = {
  id: number;
  codigo: string;
  nombre: string;
  precioCentavos: number;
  categoriaId: number | null;
  descripcion: string | null;
  /** false = ya no está en el menú. */
  activo: boolean;
  /** true = está en el menú pero hoy no hay. */
  agotado: boolean;
  grupos: number[];
  /** Los platillos que trae, si es un combo; [] = platillo normal. */
  combo: ComboAdmin;
  /** Sólo combos: lo que siempre trae y hoy no hay; mientras tanto el mesero lo ve agotado. */
  falta: string[];
  /** Opciones que en este platillo cuestan distinto de lo normal (id → centavos). */
  extras: Record<number, number>;
};
export type AdminOpcion = { id: number; nombre: string; precioExtraCentavos: number; activa: boolean };
export type AdminGrupo = { id: number; nombre: string; minimo: number; maximo: number; opciones: AdminOpcion[] };
export type AdminMesa = { id: number; nombre: string; activa: boolean };
export type AdminEmpleado = { id: number; nombre: string; rol: Rol; activo: boolean; bloqueado: boolean };
export type EstadoAdmin = {
  categorias: AdminCategoria[];
  productos: AdminProducto[];
  grupos: AdminGrupo[];
  mesas: AdminMesa[];
  empleados: AdminEmpleado[];
  /** hoy: día de negocio, para que Admin muestre qué mensaje saldría. */
  ticket: AjustesTicket & { hoy: string; restaurante: string };
  /** Direcciones como se escriben ("192.168.1.60"). cocina "" = no hay; caja null = la misma que cocina. */
  impresoras: { cocina: string; caja: string | null; guardadasEnAdmin: boolean };
};

const bool = (n: unknown) => n === 1;

export function estadoAdmin(): EstadoAdmin {
  const c = db();
  const categorias = (
    c
      .prepare(
        `SELECT id, nombre, activa, es_bebida AS esBebida,
                (SELECT json_group_array(producto_id) FROM categoria_incluye WHERE categoria_id = categorias.id) AS incluye
         FROM categorias ORDER BY orden, nombre`,
      )
      .all() as {
      id: number;
      nombre: string;
      activa: number;
      esBebida: number;
      incluye: string;
    }[]
  ).map((x) => ({ ...x, activa: bool(x.activa), esBebida: bool(x.esBebida), incluye: JSON.parse(x.incluye) as number[] }));

  const combos = combosDe("todos");
  const extras = extrasPropios("todos");
  const productos = (
    c
      .prepare(
        `SELECT p.id, p.codigo, p.nombre, p.precio_centavos AS precioCentavos, p.categoria_id AS categoriaId,
                p.descripcion, p.activo, p.agotado,
                (SELECT json_group_array(grupo_id) FROM
                   (SELECT grupo_id FROM producto_grupos WHERE producto_id = p.id ORDER BY orden)) AS grupos
         FROM productos p LEFT JOIN categorias c ON c.id = p.categoria_id
         ORDER BY c.orden IS NULL, c.orden, p.orden, p.nombre`,
      )
      .all() as (Omit<AdminProducto, "activo" | "agotado" | "grupos" | "combo" | "extras" | "falta"> & { activo: number; agotado: number; grupos: string })[]
  ).map((p) => ({
    ...p,
    activo: bool(p.activo),
    agotado: bool(p.agotado),
    grupos: JSON.parse(p.grupos) as number[],
    extras: extras.get(p.id) ?? {},
    falta: (combos.get(p.id) ?? []).filter((x) => x.opcionId === null && !x.disponible).map((x) => x.nombre),
    combo: (combos.get(p.id) ?? []).map((x) => ({ productoId: x.productoId, cantidad: x.cantidad, opcionId: x.opcionId, fijas: x.fijas.map((f) => f.id) })),
  }));

  const opciones = c
    .prepare(
      `SELECT id, grupo_id AS grupoId, nombre, precio_extra_centavos AS precioExtraCentavos, activa
       FROM opciones ORDER BY orden, id`,
    )
    .all() as { id: number; grupoId: number; nombre: string; precioExtraCentavos: number; activa: number }[];
  const grupos = (
    c.prepare(`SELECT id, nombre, minimo, maximo FROM grupos_opciones ORDER BY nombre, id`).all() as Omit<
      AdminGrupo,
      "opciones"
    >[]
  ).map((g) => ({
    ...g,
    opciones: opciones
      .filter((o) => o.grupoId === g.id)
      .map((o) => ({ id: o.id, nombre: o.nombre, precioExtraCentavos: o.precioExtraCentavos, activa: bool(o.activa) })),
  }));

  const mesas = (
    c.prepare(`SELECT id, nombre, activa FROM mesas ORDER BY orden, id`).all() as {
      id: number;
      nombre: string;
      activa: number;
    }[]
  ).map((m) => ({ ...m, activa: bool(m.activa) }));

  const ahora = new Date().toISOString();
  const empleados = (
    c
      .prepare(`SELECT id, nombre, rol, activo, bloqueado_hasta AS bloqueadoHasta FROM empleados ORDER BY activo DESC, nombre`)
      .all() as { id: number; nombre: string; rol: Rol; activo: number; bloqueadoHasta: string | null }[]
  ).map(({ bloqueadoHasta, ...e }) => ({ ...e, activo: bool(e.activo), bloqueado: !!bloqueadoHasta && bloqueadoHasta > ahora }));

  const { cocina, caja } = configImpresoras();
  return {
    categorias,
    productos,
    grupos,
    mesas,
    empleados,
    ticket: { ...ajustesTicket(), hoy: diaDeNegocio(Date.now()), restaurante: NOMBRE_RESTAURANTE },
    impresoras: { cocina: urlADireccion(cocina.url), caja: caja && urlADireccion(caja.url), guardadasEnAdmin: impresorasGuardadas().cocina !== null },
  };
}

// ---------- Acciones ----------

const id = z.number().int().positive();
const nombre = z.string().trim().min(1, "Falta el nombre").max(80, "Nombre muy largo");
const centavos = z.number().int().min(0, "El precio no puede ser negativo").max(10_000_000, "Precio demasiado alto");
const hacia = z.union([z.literal(-1), z.literal(1)]);

export const AccionSchema = z.discriminatedUnion("accion", [
  z.object({
    accion: z.literal("producto.guardar"),
    id: id.optional(),
    nombre,
    codigo: z.string().trim().max(20).optional(),
    precioCentavos: centavos,
    categoriaId: id.nullable(),
    descripcion: z.string().trim().max(300).nullable(),
    grupos: z.array(id).max(10),
    /** Lo que trae un combo; sin él (pantalla vieja) no se toca. */
    combo: z.array(z.object({ productoId: id, cantidad: z.number().int().min(1).max(20), opcionId: id.nullable(), fijas: z.array(id).max(10) })).max(40).optional(),
    /** Extras propios de este platillo; sin él (pantalla vieja) no se tocan. */
    extras: z.array(z.object({ opcionId: id, extraCentavos: centavos })).max(200).optional(),
  }),
  z.object({ accion: z.literal("producto.agotado"), id, agotado: z.boolean() }),
  z.object({ accion: z.literal("producto.activo"), id, activo: z.boolean() }),
  z.object({ accion: z.literal("producto.borrar"), id }),
  z.object({ accion: z.literal("categoria.guardar"), id: id.optional(), nombre }),
  z.object({ accion: z.literal("categoria.activa"), id, activa: z.boolean() }),
  z.object({ accion: z.literal("categoria.bebida"), id, esBebida: z.boolean() }),
  /** Lo que va con cada platillo de la categoría (fruta, café…); [] = nada. */
  z.object({ accion: z.literal("categoria.incluye"), id, productoIds: z.array(id).max(10) }),
  z.object({ accion: z.literal("categoria.mover"), id, hacia }),
  z.object({ accion: z.literal("categoria.borrar"), id }),
  z.object({
    accion: z.literal("grupo.guardar"),
    id: id.optional(),
    nombre,
    minimo: z.number().int().min(0).max(20),
    maximo: z.number().int().min(1).max(20),
  }),
  z.object({ accion: z.literal("grupo.borrar"), id }),
  z.object({ accion: z.literal("opcion.guardar"), id: id.optional(), grupoId: id, nombre, precioExtraCentavos: centavos }),
  z.object({ accion: z.literal("opcion.activa"), id, activa: z.boolean() }),
  z.object({ accion: z.literal("opcion.borrar"), id }),
  z.object({ accion: z.literal("mesa.guardar"), id: id.optional(), nombre }),
  z.object({ accion: z.literal("mesa.activa"), id, activa: z.boolean() }),
  z.object({ accion: z.literal("mesa.mover"), id, hacia }),
  z.object({
    accion: z.literal("empleado.guardar"),
    id: id.optional(),
    nombre,
    rol: z.enum(["mesero", "cocina", "caja", "admin"]),
    pin: z.string().regex(PIN_VALIDO, "El PIN debe tener 6 dígitos").optional(),
  }),
  z.object({ accion: z.literal("empleado.activo"), id, activo: z.boolean() }),
  z.object({ accion: z.literal("empleado.desbloquear"), id }),
  z.object({
    accion: z.literal("impresoras.guardar"),
    cocina: z.string().trim().max(100),
    /** null = cuentas y cortes salen en la de cocina. */
    caja: z.string().trim().max(100).nullable(),
  }),
  z.object({
    accion: z.literal("ticket.guardar"),
    mensaje: z.string().max(MAX_MENSAJE_TICKET, `El mensaje puede tener hasta ${MAX_MENSAJE_TICKET} letras`),
    fechasEspeciales: z.boolean(),
  }),
  z.object({
    accion: z.literal("ticket.listas"),
    fechas: z
      .array(
        z
          .object({
            mes: z.number().int().min(1).max(12),
            // > 0: día del mes; -1 a -4: primer a cuarto domingo.
            dia: z.number().int().min(-4).max(31).refine((d) => d !== 0, "Elige el día"),
            dias: z.number().int().min(1).max(MAX_DIAS),
            mensaje: z.string().trim().min(1, "Escribe el mensaje de la fecha").max(MAX_FRASE, `Cada frase puede tener hasta ${MAX_FRASE} letras`),
          })
          .refine((f) => f.dia <= DIAS_DEL_MES[f.mes - 1], "Ese día no existe en ese mes"),
      )
      .max(MAX_EN_LISTA, `Hasta ${MAX_EN_LISTA} fechas`),
    frases: z
      .array(z.string().trim().min(1, "La frase está vacía").max(MAX_FRASE, `Cada frase puede tener hasta ${MAX_FRASE} letras`))
      .max(MAX_EN_LISTA, `Hasta ${MAX_EN_LISTA} frases`),
  }),
]);
export type Accion = z.infer<typeof AccionSchema>;

/** Mensaje cuando choca un nombre o código único, según lo que se estaba guardando. */
const REPETIDO: Record<string, string> = {
  producto: "Ya existe un platillo con ese código",
  categoria: "Ya existe una categoría con ese nombre",
  opcion: "Ese grupo ya tiene una opción con ese nombre",
  mesa: "Ya existe una mesa con ese nombre",
  empleado: "Ya hay un empleado activo con ese nombre",
};

function existe(tabla: "productos" | "categorias" | "grupos_opciones" | "opciones" | "mesas" | "empleados", idFila: number) {
  if (!db().prepare(`SELECT 1 FROM ${tabla} WHERE id = ?`).get(idFila)) {
    throw new ErrorDeNegocio("Ya no existe; recarga la pantalla", 404);
  }
}

/** Sube o baja una fila en el orden manual y renumera todo (0, 1, 2…). */
function mover(tabla: "categorias" | "mesas", idFila: number, direccion: -1 | 1) {
  const c = db();
  const ids = (c.prepare(`SELECT id FROM ${tabla} ORDER BY orden, ${tabla === "mesas" ? "id" : "nombre"}`).all() as { id: number }[]).map(
    (f) => f.id,
  );
  const i = ids.indexOf(idFila);
  if (i < 0) throw new ErrorDeNegocio("Ya no existe; recarga la pantalla", 404);
  const j = i + direccion;
  if (j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  const poner = c.prepare(`UPDATE ${tabla} SET orden = ? WHERE id = ?`);
  ids.forEach((x, n) => poner.run(n, x));
}

function adminsActivos(excepto?: number): number {
  return (
    db()
      .prepare(`SELECT count(*) AS n FROM empleados WHERE rol = 'admin' AND activo = 1 AND id != ?`)
      .get(excepto ?? 0) as { n: number }
  ).n;
}

function codigoLibre(): string {
  const c = db();
  let n = (c.prepare(`SELECT coalesce(max(id), 0) + 1 AS n FROM productos`).get() as { n: number }).n;
  while (c.prepare(`SELECT 1 FROM productos WHERE codigo = ?`).get(`P${n}`)) n++;
  return `P${n}`;
}

function siguienteOrden(sql: string, ...args: unknown[]): number {
  return (db().prepare(`SELECT coalesce(max(orden), -1) + 1 AS n FROM ${sql}`).get(...args) as { n: number }).n;
}

function aplicar(a: Accion, yo: Empleado) {
  const c = db();
  switch (a.accion) {
    case "producto.guardar": {
      if (a.categoriaId != null) existe("categorias", a.categoriaId);
      for (const g of a.grupos) existe("grupos_opciones", g);
      const codigo = a.codigo?.toUpperCase() || undefined;
      let productoId = a.id;
      if (productoId == null) {
        const orden = siguienteOrden(`productos WHERE categoria_id IS ?`, a.categoriaId);
        productoId = Number(
          c
            .prepare(
              `INSERT INTO productos (codigo, nombre, precio_centavos, categoria_id, descripcion, orden) VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .run(codigo ?? codigoLibre(), a.nombre, a.precioCentavos, a.categoriaId, a.descripcion || null, orden).lastInsertRowid,
        );
      } else {
        existe("productos", productoId);
        const antes = c.prepare(`SELECT categoria_id AS categoriaId FROM productos WHERE id = ?`).get(productoId) as {
          categoriaId: number | null;
        };
        // Si cambia de categoría, va al final de la nueva.
        if (antes.categoriaId !== a.categoriaId) {
          c.prepare(`UPDATE productos SET orden = ? WHERE id = ?`).run(
            siguienteOrden(`productos WHERE categoria_id IS ?`, a.categoriaId),
            productoId,
          );
        }
        c.prepare(
          `UPDATE productos SET nombre = ?, precio_centavos = ?, categoria_id = ?, descripcion = ?,
             codigo = coalesce(?, codigo) WHERE id = ?`,
        ).run(a.nombre, a.precioCentavos, a.categoriaId, a.descripcion || null, codigo ?? null, productoId);
      }
      c.prepare(`DELETE FROM producto_grupos WHERE producto_id = ?`).run(productoId);
      const ligar = c.prepare(`INSERT INTO producto_grupos (producto_id, grupo_id, orden) VALUES (?, ?, ?)`);
      [...new Set(a.grupos)].forEach((g, i) => ligar.run(productoId, g, i));
      if (a.combo) guardarCombo(productoId, a.grupos, a.combo);
      if (a.extras) {
        c.prepare(`DELETE FROM producto_opcion_extra WHERE producto_id = ?`).run(productoId);
        // Sólo opciones de los grupos que el platillo sí tiene.
        const poner = c.prepare(
          `INSERT OR REPLACE INTO producto_opcion_extra (producto_id, opcion_id, extra_centavos)
           SELECT pg.producto_id, o.id, ? FROM opciones o JOIN producto_grupos pg ON pg.grupo_id = o.grupo_id WHERE o.id = ? AND pg.producto_id = ?`,
        );
        for (const x of a.extras) poner.run(x.extraCentavos, x.opcionId, productoId);
      }
      return;
    }
    case "producto.agotado":
      existe("productos", a.id);
      c.prepare(`UPDATE productos SET agotado = ? WHERE id = ?`).run(a.agotado ? 1 : 0, a.id);
      return;
    case "producto.activo": {
      existe("productos", a.id);
      const combo = a.activo ? "" : combosQueLlevan(a.id, true);
      if (combo) throw new ErrorDeNegocio(`Va en ${combo}; quítalo de ahí primero`, 409);
      // Al volver al menú, vuelve disponible.
      c.prepare(`UPDATE productos SET activo = ?, agotado = 0 WHERE id = ?`).run(a.activo ? 1 : 0, a.id);
      return;
    }
    case "producto.borrar": {
      existe("productos", a.id);
      const combo = combosQueLlevan(a.id);
      if (combo) throw new ErrorDeNegocio(`Va en ${combo}; quítalo de ahí primero`, 409);
      c.prepare(`DELETE FROM combo_platillos WHERE combo_id = ?`).run(a.id);
      c.prepare(`DELETE FROM producto_grupos WHERE producto_id = ?`).run(a.id);
      c.prepare(`DELETE FROM recetas WHERE producto_id = ?`).run(a.id);
      c.prepare(`DELETE FROM categoria_incluye WHERE producto_id = ?`).run(a.id);
      c.prepare(`DELETE FROM productos WHERE id = ?`).run(a.id);
      return;
    }

    case "categoria.guardar":
      if (a.id == null) {
        c.prepare(`INSERT INTO categorias (nombre, orden) VALUES (?, ?)`).run(a.nombre, siguienteOrden("categorias"));
      } else {
        existe("categorias", a.id);
        c.prepare(`UPDATE categorias SET nombre = ? WHERE id = ?`).run(a.nombre, a.id);
      }
      return;
    case "categoria.activa":
      existe("categorias", a.id);
      c.prepare(`UPDATE categorias SET activa = ? WHERE id = ?`).run(a.activa ? 1 : 0, a.id);
      return;
    case "categoria.bebida":
      existe("categorias", a.id);
      c.prepare(`UPDATE categorias SET es_bebida = ? WHERE id = ?`).run(a.esBebida ? 1 : 0, a.id);
      return;
    case "categoria.incluye": {
      existe("categorias", a.id);
      const ids = [...new Set(a.productoIds)];
      for (const pid of ids) {
        const p = c
          .prepare(`SELECT nombre, (SELECT count(*) FROM producto_grupos WHERE producto_id = productos.id) AS grupos FROM productos WHERE id = ?`)
          .get(pid) as { nombre: string; grupos: number } | undefined;
        if (!p) throw new ErrorDeNegocio("Ese platillo ya no existe; recarga la pantalla", 404);
        // Va en $0 y sin preguntar nada: uno con opciones (tamaño, sabor) no se puede incluir así.
        if (p.grupos) throw new ErrorDeNegocio(`${p.nombre} tiene opciones para elegir; no se puede incluir`);
      }
      c.prepare(`DELETE FROM categoria_incluye WHERE categoria_id = ?`).run(a.id);
      const poner = c.prepare(`INSERT INTO categoria_incluye (categoria_id, producto_id) VALUES (?, ?)`);
      for (const pid of ids) poner.run(a.id, pid);
      return;
    }
    case "categoria.mover":
      return mover("categorias", a.id, a.hacia);
    case "categoria.borrar":
      existe("categorias", a.id);
      if (c.prepare(`SELECT 1 FROM productos WHERE categoria_id = ?`).get(a.id)) {
        throw new ErrorDeNegocio("Todavía tiene platillos; cámbialos de categoría primero", 409);
      }
      c.prepare(`DELETE FROM categoria_incluye WHERE categoria_id = ?`).run(a.id);
      c.prepare(`DELETE FROM categorias WHERE id = ?`).run(a.id);
      return;

    case "grupo.guardar":
      if (a.minimo > a.maximo) throw new ErrorDeNegocio("El mínimo no puede ser mayor que el máximo");
      if (a.id == null) {
        c.prepare(`INSERT INTO grupos_opciones (codigo, nombre, minimo, maximo) VALUES (?, ?, ?, ?)`).run(
          `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          a.nombre,
          a.minimo,
          a.maximo,
        );
      } else {
        existe("grupos_opciones", a.id);
        c.prepare(`UPDATE grupos_opciones SET nombre = ?, minimo = ?, maximo = ? WHERE id = ?`).run(a.nombre, a.minimo, a.maximo, a.id);
      }
      return;
    case "grupo.borrar":
      existe("grupos_opciones", a.id);
      if (c.prepare(`SELECT 1 FROM producto_grupos WHERE grupo_id = ?`).get(a.id)) {
        throw new ErrorDeNegocio("Algún platillo todavía lo usa; quítaselo primero", 409);
      }
      c.prepare(`DELETE FROM recetas WHERE opcion_id IN (SELECT id FROM opciones WHERE grupo_id = ?)`).run(a.id);
      c.prepare(`DELETE FROM opciones WHERE grupo_id = ?`).run(a.id);
      c.prepare(`DELETE FROM grupos_opciones WHERE id = ?`).run(a.id);
      return;
    case "opcion.guardar":
      if (a.id == null) {
        existe("grupos_opciones", a.grupoId);
        c.prepare(`INSERT INTO opciones (grupo_id, nombre, precio_extra_centavos, orden) VALUES (?, ?, ?, ?)`).run(
          a.grupoId,
          a.nombre,
          a.precioExtraCentavos,
          siguienteOrden(`opciones WHERE grupo_id = ?`, a.grupoId),
        );
      } else {
        existe("opciones", a.id);
        c.prepare(`UPDATE opciones SET nombre = ?, precio_extra_centavos = ? WHERE id = ?`).run(a.nombre, a.precioExtraCentavos, a.id);
      }
      return;
    case "opcion.activa":
      existe("opciones", a.id);
      c.prepare(`UPDATE opciones SET activa = ? WHERE id = ?`).run(a.activa ? 1 : 0, a.id);
      return;
    case "opcion.borrar": {
      existe("opciones", a.id);
      const combo = combosConOpcionFija(a.id);
      if (combo) throw new ErrorDeNegocio(`Está fija en ${combo}; cámbialo ahí primero`, 409);
      c.prepare(`DELETE FROM combo_platillos WHERE opcion_id = ?`).run(a.id);
      c.prepare(`DELETE FROM recetas WHERE opcion_id = ?`).run(a.id);
      c.prepare(`DELETE FROM opciones WHERE id = ?`).run(a.id);
      return;
    }

    case "mesa.guardar":
      if (a.id == null) {
        c.prepare(`INSERT INTO mesas (nombre, orden) VALUES (?, ?)`).run(a.nombre, siguienteOrden("mesas"));
      } else {
        existe("mesas", a.id);
        c.prepare(`UPDATE mesas SET nombre = ? WHERE id = ?`).run(a.nombre, a.id);
      }
      return;
    case "mesa.activa":
      existe("mesas", a.id);
      if (!a.activa && c.prepare(`SELECT 1 FROM cuentas WHERE mesa_id = ? AND estado = 'abierta'`).get(a.id)) {
        // Si se oculta, la cuenta deja de verse en los teléfonos de los meseros.
        throw new ErrorDeNegocio("Esa mesa tiene una cuenta abierta; cóbrala antes de ocultarla", 409);
      }
      c.prepare(`UPDATE mesas SET activa = ? WHERE id = ?`).run(a.activa ? 1 : 0, a.id);
      return;
    case "mesa.mover":
      return mover("mesas", a.id, a.hacia);

    case "empleado.guardar": {
      if (a.id == null) {
        if (!a.pin) throw new ErrorDeNegocio("Falta el PIN");
        c.prepare(`INSERT INTO empleados (nombre, rol, pin_hash) VALUES (?, ?, ?)`).run(a.nombre, a.rol, hashPin(a.pin));
        return;
      }
      existe("empleados", a.id);
      const antes = c.prepare(`SELECT rol, activo FROM empleados WHERE id = ?`).get(a.id) as { rol: Rol; activo: number };
      if (antes.rol === "admin" && a.rol !== "admin" && antes.activo && adminsActivos(a.id) === 0) {
        throw new ErrorDeNegocio("Debe quedar al menos un administrador");
      }
      c.prepare(`UPDATE empleados SET nombre = ?, rol = ? WHERE id = ?`).run(a.nombre, a.rol, a.id);
      if (a.pin) {
        c.prepare(`UPDATE empleados SET pin_hash = ?, fallos = 0, bloqueado_hasta = NULL WHERE id = ?`).run(hashPin(a.pin), a.id);
      }
      // PIN o rol nuevos: sus sesiones abiertas dejan de valer (salvo la tuya, si te editas a ti).
      if ((a.pin || a.rol !== antes.rol) && a.id !== yo.id) {
        c.prepare(`DELETE FROM sesiones WHERE empleado_id = ?`).run(a.id);
      }
      return;
    }
    case "empleado.activo": {
      existe("empleados", a.id);
      if (!a.activo) {
        if (a.id === yo.id) throw new ErrorDeNegocio("No puedes desactivarte a ti mismo");
        const { rol } = c.prepare(`SELECT rol FROM empleados WHERE id = ?`).get(a.id) as { rol: Rol };
        if (rol === "admin" && adminsActivos(a.id) === 0) throw new ErrorDeNegocio("Debe quedar al menos un administrador");
        c.prepare(`DELETE FROM sesiones WHERE empleado_id = ?`).run(a.id);
      }
      c.prepare(`UPDATE empleados SET activo = ?, fallos = 0, bloqueado_hasta = NULL WHERE id = ?`).run(a.activo ? 1 : 0, a.id);
      return;
    }
    case "empleado.desbloquear": {
      existe("empleados", a.id);
      c.prepare(`UPDATE empleados SET fallos = 0, bloqueado_hasta = NULL WHERE id = ?`).run(a.id);
      return;
    }
    case "impresoras.guardar": {
      // Dejar cocina sin impresora daría por impresas las comandas pendientes sin que salgan en papel.
      if (!a.cocina) throw new ErrorDeNegocio("Falta la IP de la impresora de cocina", 400);
      const cocina = urlDeImpresora(a.cocina, "cocina");
      const caja = a.caja === null ? "" : urlDeImpresora(a.caja, "caja");
      guardarImpresoras({ cocina, caja: caja && mismaImpresora(caja, cocina) ? "" : caja });
      return;
    }
    case "ticket.listas":
      guardarListas({ fechas: a.fechas, frases: a.frases });
      return;
    case "ticket.guardar":
      guardarAjustesTicket({ mensaje: a.mensaje.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n"), fechasEspeciales: a.fechasEspeciales });
      return;
  }
}

export function urlDeImpresora(direccion: string, cual: "cocina" | "caja"): string {
  const url = direccionAUrl(direccion);
  if (!url) throw new ErrorDeNegocio(`La IP de la impresora de ${cual} está mal escrita: son cuatro números con puntos, como 192.168.1.60`, 400);
  return url;
}

/** Aplica la acción en una transacción y avisa a los teléfonos si cambió el menú o las mesas. */
export function ejecutarAccion(a: Accion, yo: Empleado) {
  try {
    db().transaction(() => aplicar(a, yo)).immediate();
  } catch (e) {
    if ((e as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") {
      throw new ErrorDeNegocio(REPETIDO[a.accion.split(".")[0]] ?? "Ya existe", 409);
    }
    if ((e as { code?: string }).code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
      throw new ErrorDeNegocio("No se puede borrar: ya se usó en una venta. Mejor ocúltalo.", 409);
    }
    throw e;
  }
  if (a.accion === "impresoras.guardar") return reconfigurarImpresoras(); // ya guardado: la cola lo lee de la base
  if (!a.accion.startsWith("empleado.") && !a.accion.startsWith("ticket.")) publicar({ tipo: "catalogo" });
}
