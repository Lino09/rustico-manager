// Consultas listas para usar en /backstage. Se pueden editar antes de correrlas.
// `desfase`: minutos de la zona del restaurante respecto a UTC ahora (México: -360), para agrupar
// por hora local en SQL, que sólo sabe de UTC.

export type Atajo = { nombre: string; sql: (desfase: number) => string };

const hace = (que: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '${que}')`;

export const ATAJOS: Atajo[] = [
  {
    nombre: "Comandas (24 h)",
    sql: () => `SELECT c.id AS comanda, m.nombre AS mesa, cu.nombre AS cuenta, e.nombre AS mesero, c.creada_en,
       c.total_centavos, c.estado, c.lista_en, c.cuenta_id
FROM comandas c
JOIN mesas m ON m.id = c.mesa_id
LEFT JOIN cuentas cu ON cu.id = c.cuenta_id
LEFT JOIN empleados e ON e.id = c.mesero_id
WHERE c.creada_en >= ${hace("-1 day")}
ORDER BY c.id DESC`,
  },
  {
    nombre: "Cuentas abiertas",
    sql: () => `SELECT cu.id AS cuenta, m.nombre AS mesa, cu.nombre, cu.abierta_en, cu.personas,
       (SELECT count(*) FROM comandas c WHERE c.cuenta_id = cu.id) AS rondas,
       (SELECT coalesce(sum(c.total_centavos), 0) FROM comandas c WHERE c.cuenta_id = cu.id) AS pedido_centavos
FROM cuentas cu
JOIN mesas m ON m.id = cu.mesa_id
WHERE cu.estado = 'abierta'
ORDER BY cu.abierta_en`,
  },
  {
    nombre: "Tickets que no salieron",
    sql: () => `SELECT id AS ticket, tipo, comanda_id, estado, intentos, ultimo_error, creado_en
FROM trabajos_impresion
WHERE estado <> 'impreso'
ORDER BY id DESC
LIMIT 200`,
  },
  {
    nombre: "Lo más vendido (7 días)",
    sql: () => `SELECT l.nombre_producto AS platillo,
       sum(l.cantidad - l.cancelada) AS piezas,
       sum((l.cantidad - l.cancelada) * l.precio_unitario_centavos) AS venta_centavos
FROM comanda_lineas l
JOIN comandas c ON c.id = l.comanda_id
WHERE c.creada_en >= ${hace("-7 days")} AND l.incluido = 0
GROUP BY l.nombre_producto
HAVING piezas > 0
ORDER BY piezas DESC
LIMIT 30`,
  },
  {
    nombre: "Cobrado por hora (24 h)",
    sql: (desfase) => `SELECT strftime('%H:00', p.creado_en, '${desfase} minutes') AS hora,
       count(*) AS pagos,
       sum(p.monto_centavos) AS cobrado_centavos,
       sum(p.propina_centavos) AS propinas_centavos
FROM pagos p
WHERE p.anulado = 0 AND p.creado_en >= ${hace("-1 day")}
GROUP BY hora
ORDER BY hora`,
  },
  {
    nombre: "Cancelaciones (7 días)",
    sql: () => `SELECT ca.creada_en, ca.comanda_id, ca.cantidad, ca.motivo, e.nombre AS pidio, a.nombre AS autorizo, ca.monto_centavos
FROM cancelaciones ca
JOIN empleados e ON e.id = ca.empleado_id
JOIN empleados a ON a.id = ca.autorizo_id
WHERE ca.creada_en >= ${hace("-7 days")}
ORDER BY ca.id DESC`,
  },
  {
    nombre: "Descuentos (7 días)",
    sql: () => `SELECT d.creado_en, d.cuenta_id, d.tipo, d.porcentaje, d.monto_centavos, d.motivo,
       e.nombre AS dio, a.nombre AS autorizo, d.quitado
FROM descuentos d
JOIN empleados e ON e.id = d.empleado_id
LEFT JOIN empleados a ON a.id = d.autorizo_id
WHERE d.creado_en >= ${hace("-7 days")}
ORDER BY d.id DESC`,
  },
  {
    nombre: "Caja del turno abierto",
    sql: () => `SELECT mc.creado_en, mc.tipo, mc.monto_centavos, mc.motivo, e.nombre AS quien, mc.anulado
FROM movimientos_caja mc
JOIN empleados e ON e.id = mc.empleado_id
WHERE mc.turno_id = (SELECT id FROM turnos WHERE cerrado_en IS NULL ORDER BY id DESC LIMIT 1)
ORDER BY mc.id DESC`,
  },
  {
    nombre: "Inventario bajo mínimo",
    sql: () => `SELECT i.nombre, i.stock, i.minimo, i.unidad, z.nombre AS zona
FROM insumos i
LEFT JOIN zonas_inventario z ON z.id = i.zona_id
WHERE i.activo = 1 AND i.stock < i.minimo
ORDER BY z.orden, i.nombre`,
  },
  {
    nombre: "Empleados",
    sql: () => `SELECT id, nombre, rol, activo, fallos, bloqueado_hasta
FROM empleados
ORDER BY activo DESC, rol, nombre`,
  },
];
