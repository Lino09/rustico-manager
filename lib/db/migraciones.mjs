// Migraciones simples: cada entrada se aplica una sola vez, en orden.
// La versión aplicada se guarda en `PRAGMA user_version`.
// Nunca edites una migración ya aplicada: agrega una nueva al final.
//
// Es .mjs (no .ts) para que también la usen los scripts de terminal
// (scripts/*.mjs) sin tener que arrancar el servidor primero.

/** @type {string[]} */
export const migraciones = [
  // 1 — esquema base del sprint 1
  `
  CREATE TABLE mesas (
    id      INTEGER PRIMARY KEY,
    nombre  TEXT    NOT NULL UNIQUE,
    activa  INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1))
  );

  CREATE TABLE productos (
    id               INTEGER PRIMARY KEY,
    codigo           TEXT    NOT NULL UNIQUE,
    nombre           TEXT    NOT NULL,
    precio_centavos  INTEGER NOT NULL CHECK (precio_centavos >= 0),
    activo           INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1))
  );

  CREATE TABLE comandas (
    id              INTEGER PRIMARY KEY,
    envio_id        TEXT    NOT NULL UNIQUE,           -- generado por el cliente (idempotencia)
    mesa_id         INTEGER NOT NULL REFERENCES mesas(id),
    estado          TEXT    NOT NULL DEFAULT 'abierta'
                    CHECK (estado IN ('abierta', 'cerrada', 'cancelada')),
    total_centavos  INTEGER NOT NULL CHECK (total_centavos >= 0),
    creada_en       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX comandas_estado ON comandas(estado);

  CREATE TABLE comanda_lineas (
    id                        INTEGER PRIMARY KEY,
    comanda_id                INTEGER NOT NULL REFERENCES comandas(id),
    producto_id               INTEGER NOT NULL REFERENCES productos(id),
    nombre_producto           TEXT    NOT NULL,        -- copia al momento de pedir
    precio_unitario_centavos  INTEGER NOT NULL,        -- copia al momento de pedir
    cantidad                  INTEGER NOT NULL CHECK (cantidad > 0),
    notas                     TEXT
  );
  CREATE INDEX comanda_lineas_comanda ON comanda_lineas(comanda_id);

  CREATE TABLE trabajos_impresion (
    id                    INTEGER PRIMARY KEY,
    tipo                  TEXT    NOT NULL CHECK (tipo IN ('comanda', 'cambio', 'cuenta', 'corte')),
    comanda_id            INTEGER REFERENCES comandas(id),
    contenido             TEXT    NOT NULL,            -- JSON con lo necesario para la plantilla
    estado                TEXT    NOT NULL DEFAULT 'pendiente'
                          CHECK (estado IN ('pendiente', 'imprimiendo', 'impreso', 'fallido')),
    intentos              INTEGER NOT NULL DEFAULT 0,
    ultimo_error          TEXT,
    siguiente_intento_en  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    creado_en             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    impreso_en            TEXT
  );
  CREATE INDEX trabajos_impresion_cola ON trabajos_impresion(estado, siguiente_intento_en);
  `,

  // 2 — datos de prueba: mesas y menú de 5 platillos
  `
  INSERT INTO mesas (nombre) VALUES
    ('Mesa 1'), ('Mesa 2'), ('Mesa 3'), ('Mesa 4'), ('Mesa 5'), ('Barra'), ('Para llevar');

  INSERT INTO productos (codigo, nombre, precio_centavos) VALUES
    ('TAC', 'Tacos al pastor (3)',       9500),
    ('ENC', 'Enchiladas verdes',        12000),
    ('QES', 'Quesadilla de champiñón',   6500),
    ('POZ', 'Pozole rojo',              14000),
    ('AGU', 'Agua de jamaica',           3500);
  `,

  // 3 — marca de reimpresión: un trabajo que quedó "imprimiendo" cuando se cayó el
  // servidor pudo haber salido o no; se reimprime avisando que puede ser duplicado.
  `
  ALTER TABLE trabajos_impresion
    ADD COLUMN posible_duplicado INTEGER NOT NULL DEFAULT 0 CHECK (posible_duplicado IN (0, 1));
  `,

  // 4 — empleados con PIN, sesiones, y quién tomó cada comanda
  `
  CREATE TABLE empleados (
    id               INTEGER PRIMARY KEY,
    nombre           TEXT    NOT NULL,
    rol              TEXT    NOT NULL CHECK (rol IN ('mesero', 'cocina', 'caja', 'admin')),
    pin_hash         TEXT    NOT NULL,                 -- scrypt$sal$hash
    activo           INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
    fallos           INTEGER NOT NULL DEFAULT 0,       -- PIN incorrecto seguidos
    bloqueado_hasta  TEXT
  );
  CREATE UNIQUE INDEX empleados_nombre_activo ON empleados(nombre) WHERE activo = 1;

  CREATE TABLE sesiones (
    token_hash   TEXT    PRIMARY KEY,                  -- sha256 del token de la cookie
    empleado_id  INTEGER NOT NULL REFERENCES empleados(id),
    creada_en    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expira_en    TEXT    NOT NULL
  );
  CREATE INDEX sesiones_empleado ON sesiones(empleado_id);

  ALTER TABLE comandas ADD COLUMN mesero_id INTEGER REFERENCES empleados(id);
  `,

  // 5 — categorías y grupos de opciones (tamaño de pizza, salsa, término…)
  `
  CREATE TABLE categorias (
    id      INTEGER PRIMARY KEY,
    nombre  TEXT    NOT NULL UNIQUE,
    orden   INTEGER NOT NULL DEFAULT 0,
    activa  INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1))
  );

  ALTER TABLE productos ADD COLUMN categoria_id INTEGER REFERENCES categorias(id);
  ALTER TABLE productos ADD COLUMN descripcion TEXT;
  ALTER TABLE productos ADD COLUMN orden INTEGER NOT NULL DEFAULT 0;

  -- Un grupo se elige al pedir: "Tamaño" (Chica/Grande), "Salsa" (BBQ, Búfalo…).
  -- minimo 0 = opcional; maximo > 1 = se pueden elegir varias.
  CREATE TABLE grupos_opciones (
    id      INTEGER PRIMARY KEY,
    codigo  TEXT    NOT NULL UNIQUE,
    nombre  TEXT    NOT NULL,
    minimo  INTEGER NOT NULL DEFAULT 1,
    maximo  INTEGER NOT NULL DEFAULT 1,
    CHECK (minimo >= 0 AND maximo >= 1 AND minimo <= maximo)
  );

  CREATE TABLE opciones (
    id                     INTEGER PRIMARY KEY,
    grupo_id               INTEGER NOT NULL REFERENCES grupos_opciones(id),
    nombre                 TEXT    NOT NULL,
    precio_extra_centavos  INTEGER NOT NULL DEFAULT 0 CHECK (precio_extra_centavos >= 0),
    orden                  INTEGER NOT NULL DEFAULT 0,
    activa                 INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1)),
    UNIQUE (grupo_id, nombre)
  );

  CREATE TABLE producto_grupos (
    producto_id  INTEGER NOT NULL REFERENCES productos(id),
    grupo_id     INTEGER NOT NULL REFERENCES grupos_opciones(id),
    orden        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (producto_id, grupo_id)
  );

  -- Lo elegido en cada línea, copiado al momento de pedir.
  CREATE TABLE comanda_linea_opciones (
    id                     INTEGER PRIMARY KEY,
    linea_id               INTEGER NOT NULL REFERENCES comanda_lineas(id),
    opcion_id              INTEGER REFERENCES opciones(id),
    grupo                  TEXT    NOT NULL,
    nombre                 TEXT    NOT NULL,
    precio_extra_centavos  INTEGER NOT NULL
  );
  CREATE INDEX comanda_linea_opciones_linea ON comanda_linea_opciones(linea_id);
  `,

  // 6 — pantalla de admin: "agotado" (hoy no hay, vuelve mañana) es distinto de
  // "activo" (ya no está en el menú). Orden manual de las mesas.
  `
  ALTER TABLE productos ADD COLUMN agotado INTEGER NOT NULL DEFAULT 0 CHECK (agotado IN (0, 1));
  ALTER TABLE mesas ADD COLUMN orden INTEGER NOT NULL DEFAULT 0;
  UPDATE mesas SET orden = id;
  `,

  // 7 — cuentas abiertas (varias rondas por mesa), comanda lista en cocina, cancelaciones
  `
  -- Lo que se cobra al final. Normalmente una por mesa; "cuenta aparte" permite
  -- varias en la misma mesa (pagan por separado, para llevar).
  CREATE TABLE cuentas (
    id           INTEGER PRIMARY KEY,
    mesa_id      INTEGER NOT NULL REFERENCES mesas(id),
    nombre       TEXT,
    estado       TEXT    NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'cerrada', 'cancelada')),
    abierta_en   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    abierta_por  INTEGER REFERENCES empleados(id),
    cerrada_en   TEXT
  );
  CREATE INDEX cuentas_estado_mesa ON cuentas(estado, mesa_id);

  ALTER TABLE comandas ADD COLUMN cuenta_id INTEGER REFERENCES cuentas(id);
  -- Cocina la marcó lista (sale de la pantalla de cocina). NULL = pendiente.
  ALTER TABLE comandas ADD COLUMN lista_en TEXT;
  CREATE INDEX comandas_cuenta ON comandas(cuenta_id);
  CREATE INDEX comandas_pendientes ON comandas(lista_en) WHERE lista_en IS NULL;

  -- Piezas canceladas de la línea (0..cantidad). El total de la comanda las descuenta.
  ALTER TABLE comanda_lineas ADD COLUMN cancelada INTEGER NOT NULL DEFAULT 0;

  -- Bitácora: quién canceló qué, por qué y quién lo autorizó.
  CREATE TABLE cancelaciones (
    id           INTEGER PRIMARY KEY,
    envio_id     TEXT    NOT NULL UNIQUE,  -- idempotencia: reintentar no cancela dos veces
    comanda_id   INTEGER NOT NULL REFERENCES comandas(id),
    linea_id     INTEGER REFERENCES comanda_lineas(id),  -- NULL = la comanda completa
    cantidad     INTEGER NOT NULL,
    motivo       TEXT    NOT NULL,
    empleado_id  INTEGER NOT NULL REFERENCES empleados(id),
    autorizo_id  INTEGER NOT NULL REFERENCES empleados(id),
    creada_en    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX cancelaciones_comanda ON cancelaciones(comanda_id);
  `,

  // 8 — cobro y corte de caja
  `
  -- Un turno de caja: se abre con un fondo de efectivo y se cierra con el corte.
  CREATE TABLE turnos (
    id                          INTEGER PRIMARY KEY,
    abierto_en                  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    abierto_por                 INTEGER NOT NULL REFERENCES empleados(id),
    fondo_centavos              INTEGER NOT NULL DEFAULT 0 CHECK (fondo_centavos >= 0),
    cerrado_en                  TEXT,
    cerrado_por                 INTEGER REFERENCES empleados(id),
    efectivo_contado_centavos   INTEGER,
    notas                       TEXT
  );
  -- Sólo un turno abierto a la vez.
  CREATE UNIQUE INDEX turnos_uno_abierto ON turnos((cerrado_en IS NULL)) WHERE cerrado_en IS NULL;

  -- Una cuenta se puede pagar en partes (mitad tarjeta, mitad efectivo).
  CREATE TABLE pagos (
    id                 INTEGER PRIMARY KEY,
    envio_id           TEXT    NOT NULL UNIQUE,  -- idempotencia: un reintento no cobra dos veces
    cuenta_id          INTEGER NOT NULL REFERENCES cuentas(id),
    turno_id           INTEGER NOT NULL REFERENCES turnos(id),
    metodo             TEXT    NOT NULL CHECK (metodo IN ('efectivo', 'tarjeta', 'transferencia')),
    monto_centavos     INTEGER NOT NULL CHECK (monto_centavos > 0),     -- lo que se abona a la cuenta
    propina_centavos   INTEGER NOT NULL DEFAULT 0 CHECK (propina_centavos >= 0),
    recibido_centavos  INTEGER,                                         -- efectivo: con cuánto pagó
    empleado_id        INTEGER NOT NULL REFERENCES empleados(id),
    creado_en          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    anulado            INTEGER NOT NULL DEFAULT 0 CHECK (anulado IN (0, 1)),
    anulado_por        INTEGER REFERENCES empleados(id),
    anulado_motivo     TEXT
  );
  CREATE INDEX pagos_cuenta ON pagos(cuenta_id);
  CREATE INDEX pagos_turno ON pagos(turno_id);

  ALTER TABLE cuentas ADD COLUMN cerrada_por INTEGER REFERENCES empleados(id);
  -- Lo que valía lo cancelado, para el corte.
  ALTER TABLE cancelaciones ADD COLUMN monto_centavos INTEGER NOT NULL DEFAULT 0;
  `,

  // 9 — inventario de insumos con recetas
  `
  -- Lo que se compra y se gasta (carne, pan, queso…). Las cantidades van en la unidad
  -- base del insumo; REAL porque las recetas usan fracciones (0.5 pieza, 12.5 g).
  CREATE TABLE insumos (
    id                       INTEGER PRIMARY KEY,
    nombre                   TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    unidad                   TEXT    NOT NULL CHECK (unidad IN ('g', 'ml', 'pieza')),
    stock                    REAL    NOT NULL DEFAULT 0,  -- = suma de sus movimientos (se lleva al día)
    minimo                   REAL    NOT NULL DEFAULT 0 CHECK (minimo >= 0),  -- avisar al bajar de aquí
    costo_unitario_centavos  REAL    CHECK (costo_unitario_centavos >= 0),     -- por g / ml / pieza
    activo                   INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
    creado_en                TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  -- Qué gasta un platillo, o qué cambia una opción ("Arrachera" en nachos, "Grande" en pizza).
  -- En opciones se permite negativo ("Sin pan").
  CREATE TABLE recetas (
    id           INTEGER PRIMARY KEY,
    producto_id  INTEGER REFERENCES productos(id),
    opcion_id    INTEGER REFERENCES opciones(id),
    insumo_id    INTEGER NOT NULL REFERENCES insumos(id),
    cantidad     REAL    NOT NULL CHECK (cantidad <> 0),
    CHECK ((producto_id IS NULL) <> (opcion_id IS NULL)),
    CHECK (producto_id IS NULL OR cantidad > 0)
  );
  CREATE UNIQUE INDEX recetas_producto ON recetas(producto_id, insumo_id) WHERE producto_id IS NOT NULL;
  CREATE UNIQUE INDEX recetas_opcion ON recetas(opcion_id, insumo_id) WHERE opcion_id IS NOT NULL;

  -- Cada cambio de existencia, con el saldo que dejó: así siempre se sabe por qué hay lo que hay.
  CREATE TABLE movimientos_inventario (
    id              INTEGER PRIMARY KEY,
    insumo_id       INTEGER NOT NULL REFERENCES insumos(id),
    tipo            TEXT    NOT NULL CHECK (tipo IN ('venta', 'devolucion', 'compra', 'merma', 'conteo')),
    cantidad        REAL    NOT NULL,             -- + entra, - sale
    saldo           REAL    NOT NULL,             -- stock después del movimiento
    comanda_id      INTEGER REFERENCES comandas(id),
    linea_id        INTEGER REFERENCES comanda_lineas(id),
    cancelacion_id  INTEGER REFERENCES cancelaciones(id),
    costo_centavos  INTEGER,                      -- compra: lo que se pagó en total
    lote            TEXT,                         -- los movimientos de un mismo conteo
    nota            TEXT,
    empleado_id     INTEGER REFERENCES empleados(id),
    creado_en       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX movimientos_insumo ON movimientos_inventario(insumo_id, id);
  CREATE INDEX movimientos_linea ON movimientos_inventario(linea_id) WHERE linea_id IS NOT NULL;
  CREATE INDEX movimientos_lote ON movimientos_inventario(lote) WHERE lote IS NOT NULL;
  `,

  // 10: el conteo guarda lo que se contó. El saldo puede ser menor: se le resta lo que se
  // vendió entre que se contó ese insumo y que se guardó el conteo (contar en servicio).
  `
  ALTER TABLE movimientos_inventario ADD COLUMN contado REAL;
  `,

  // 11 — caja completa: dinero que entra y sale del cajón a medio turno, descuentos y cortesías
  `
  -- Efectivo que se saca (pago a proveedor, gas, adelanto) o se mete (más cambio) durante
  -- el turno. El corte lo resta o suma a lo que debe haber.
  CREATE TABLE movimientos_caja (
    id                        INTEGER PRIMARY KEY,
    envio_id                  TEXT    NOT NULL UNIQUE,   -- idempotencia
    turno_id                  INTEGER NOT NULL REFERENCES turnos(id),
    tipo                      TEXT    NOT NULL CHECK (tipo IN ('entrada', 'salida')),
    monto_centavos            INTEGER NOT NULL CHECK (monto_centavos > 0),
    motivo                    TEXT    NOT NULL,
    -- Una compra de inventario que se pagó con dinero del cajón.
    movimiento_inventario_id  INTEGER REFERENCES movimientos_inventario(id),
    empleado_id               INTEGER NOT NULL REFERENCES empleados(id),
    creado_en                 TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    anulado                   INTEGER NOT NULL DEFAULT 0 CHECK (anulado IN (0, 1)),
    anulado_por               INTEGER REFERENCES empleados(id),
    anulado_en                TEXT
  );
  CREATE INDEX movimientos_caja_turno ON movimientos_caja(turno_id);

  -- Descuentos de una cuenta: un porcentaje, un monto fijo o un platillo de cortesía.
  -- Lo que descuentan se calcula al momento (lib/descuentos-calculo.ts): si se agrega una
  -- ronda, el porcentaje también la cubre.
  CREATE TABLE descuentos (
    id              INTEGER PRIMARY KEY,
    envio_id        TEXT    NOT NULL UNIQUE,
    cuenta_id       INTEGER NOT NULL REFERENCES cuentas(id),
    tipo            TEXT    NOT NULL CHECK (tipo IN ('porcentaje', 'monto', 'cortesia')),
    porcentaje      INTEGER CHECK (porcentaje BETWEEN 1 AND 100),
    monto_centavos  INTEGER CHECK (monto_centavos > 0),
    linea_id        INTEGER REFERENCES comanda_lineas(id),
    cantidad        INTEGER CHECK (cantidad > 0),
    motivo          TEXT    NOT NULL,
    empleado_id     INTEGER NOT NULL REFERENCES empleados(id),
    autorizo_id     INTEGER NOT NULL REFERENCES empleados(id),
    creado_en       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    quitado         INTEGER NOT NULL DEFAULT 0 CHECK (quitado IN (0, 1)),
    quitado_por     INTEGER REFERENCES empleados(id),
    quitado_en      TEXT,
    CHECK ((tipo = 'porcentaje') = (porcentaje IS NOT NULL)),
    CHECK ((tipo = 'monto') = (monto_centavos IS NOT NULL)),
    CHECK ((tipo = 'cortesia') = (linea_id IS NOT NULL AND cantidad IS NOT NULL))
  );
  CREATE INDEX descuentos_cuenta ON descuentos(cuenta_id);
  `,

  // 12 — pasar platillos entre cuentas, cambiar de mesa y juntar cuentas
  `
  -- Una "ronda pasada": platillos que se movieron de otra comanda a esta cuenta. Apunta a la
  -- comanda de cocina original (la que se cocinó): al marcarla lista, ésta también.
  ALTER TABLE comandas ADD COLUMN origen_comanda_id INTEGER REFERENCES comandas(id);
  -- Si una línea se partió al pasar algunas piezas, la parte nueva apunta a la original:
  -- el inventario de la venta quedó en la original y se reparte entre las dos.
  ALTER TABLE comanda_lineas ADD COLUMN origen_linea_id INTEGER REFERENCES comanda_lineas(id);
  -- Cuenta que se juntó con otra (queda 'cancelada' y vacía; todo pasó a ésta).
  ALTER TABLE cuentas ADD COLUMN unida_a INTEGER REFERENCES cuentas(id);

  -- Bitácora: quién movió qué, de dónde a dónde.
  CREATE TABLE traspasos (
    id                 INTEGER PRIMARY KEY,
    envio_id           TEXT    NOT NULL UNIQUE,  -- idempotencia
    tipo               TEXT    NOT NULL CHECK (tipo IN ('platillos', 'mesa', 'juntar')),
    cuenta_origen_id   INTEGER NOT NULL REFERENCES cuentas(id),
    cuenta_destino_id  INTEGER NOT NULL REFERENCES cuentas(id),
    mesa_origen_id     INTEGER NOT NULL REFERENCES mesas(id),
    mesa_destino_id    INTEGER NOT NULL REFERENCES mesas(id),
    detalle            TEXT,                     -- JSON: qué platillos y cuántos
    empleado_id        INTEGER NOT NULL REFERENCES empleados(id),
    creado_en          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX traspasos_origen ON traspasos(cuenta_origen_id);
  CREATE INDEX traspasos_destino ON traspasos(cuenta_destino_id);
  `,

  // 13 — que todo funcione aunque cocina no use la pantalla
  `
  -- 1 = nadie de cocina la marcó: el sistema la dio por servida (se cobró la cuenta hace rato,
  -- o es de un día anterior). lista_en guarda cuándo.
  ALTER TABLE comandas ADD COLUMN lista_auto INTEGER NOT NULL DEFAULT 0 CHECK (lista_auto IN (0, 1));
  -- Al cancelar: ¿ya se había preparado? 1 = sí (no regresa al inventario), 0 = no, NULL = no se preguntó.
  ALTER TABLE cancelaciones ADD COLUMN preparada INTEGER CHECK (preparada IN (0, 1));
  `,

  // 14 — bebidas en ticket aparte, impreso en caja (no en cocina)
  `
  ALTER TABLE categorias ADD COLUMN es_bebida INTEGER NOT NULL DEFAULT 0 CHECK (es_bebida IN (0, 1));

  -- SQLite no permite ampliar un CHECK con ALTER: se reconstruye la tabla igual, con 'bebidas' de más.
  CREATE TABLE trabajos_impresion_nueva (
    id                    INTEGER PRIMARY KEY,
    tipo                  TEXT    NOT NULL CHECK (tipo IN ('comanda', 'cambio', 'cuenta', 'corte', 'bebidas')),
    comanda_id            INTEGER REFERENCES comandas(id),
    contenido             TEXT    NOT NULL,
    estado                TEXT    NOT NULL DEFAULT 'pendiente'
                          CHECK (estado IN ('pendiente', 'imprimiendo', 'impreso', 'fallido')),
    intentos              INTEGER NOT NULL DEFAULT 0,
    ultimo_error          TEXT,
    siguiente_intento_en  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    creado_en             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    impreso_en            TEXT,
    posible_duplicado     INTEGER NOT NULL DEFAULT 0 CHECK (posible_duplicado IN (0, 1))
  );
  INSERT INTO trabajos_impresion_nueva
    SELECT id, tipo, comanda_id, contenido, estado, intentos, ultimo_error, siguiente_intento_en, creado_en, impreso_en, posible_duplicado
    FROM trabajos_impresion;
  DROP TABLE trabajos_impresion;
  ALTER TABLE trabajos_impresion_nueva RENAME TO trabajos_impresion;
  CREATE INDEX trabajos_impresion_cola ON trabajos_impresion(estado, siguiente_intento_en);
  `,

  // 15 — ajustes sueltos que el dueño cambia desde Admin (p. ej. el mensaje del ticket)
  `
  CREATE TABLE ajustes (
    clave           TEXT PRIMARY KEY,
    valor           TEXT NOT NULL,
    actualizado_en  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  `,

  // 16 — cuántas personas comieron en la cuenta (opcional): gasto por persona en reportes y corte
  `
  ALTER TABLE cuentas ADD COLUMN personas INTEGER CHECK (personas IS NULL OR personas BETWEEN 1 AND 99);
  `,

  // 17 — zonas del inventario (carnes frías, pan, fruta y verdura…): el conteo sigue el recorrido
  `
  CREATE TABLE zonas_inventario (
    id      INTEGER PRIMARY KEY,
    nombre  TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    orden   INTEGER NOT NULL DEFAULT 0,
    activa  INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1))
  );
  ALTER TABLE insumos ADD COLUMN zona_id INTEGER REFERENCES zonas_inventario(id);
  `,

  // 18 — qué turno es (mañana o tarde): sale en el corte y en los reportes; NULL = no se dijo
  `
  ALTER TABLE turnos ADD COLUMN nombre TEXT CHECK (nombre IS NULL OR nombre IN ('manana', 'tarde'));
  `,

  // 19 — lo que incluye cada platillo de una categoría (almuerzo → fruta y café): el mesero
  // confirma cuántos al enviar; van en $0 y en su propia sección de la comanda
  `
  CREATE TABLE categoria_incluye (
    categoria_id  INTEGER NOT NULL REFERENCES categorias(id),
    producto_id   INTEGER NOT NULL REFERENCES productos(id),
    PRIMARY KEY (categoria_id, producto_id)
  );
  ALTER TABLE comanda_lineas ADD COLUMN incluido INTEGER NOT NULL DEFAULT 0 CHECK (incluido IN (0, 1));
  `,

  // 20 — índices para que nada se vuelva lento con meses de ventas. Sin ellos, cada comanda
  // buscaba su ticket recorriendo todas las impresiones, y los reportes y la caja recorrían
  // todas las cuentas, pagos y comandas. Sólo agrega índices: la versión anterior ni se entera.
  `
  CREATE INDEX trabajos_impresion_comanda ON trabajos_impresion(comanda_id, tipo) WHERE comanda_id IS NOT NULL;
  CREATE INDEX trabajos_impresion_tipo_creado ON trabajos_impresion(tipo, creado_en);
  CREATE INDEX cuentas_estado_cerrada ON cuentas(estado, cerrada_en);
  CREATE INDEX cuentas_abierta ON cuentas(abierta_en);
  CREATE INDEX comandas_creada ON comandas(creada_en);
  CREATE INDEX pagos_creado ON pagos(creado_en);
  CREATE INDEX cancelaciones_creada ON cancelaciones(creada_en);
  CREATE INDEX movimientos_caja_creado ON movimientos_caja(creado_en);
  CREATE INDEX movimientos_insumo_creado ON movimientos_inventario(insumo_id, creado_en);
  `,

  // 21 — notas a caja desde /backstage: salen en la pantalla de caja hasta que alguien da
  // "Enterado" (y, si se pidió, también impresas en caja). para_empleado_id NULL = todas las cajas.
  `
  CREATE TABLE notas_caja (
    id                INTEGER PRIMARY KEY,
    texto             TEXT    NOT NULL,
    de_empleado_id    INTEGER NOT NULL REFERENCES empleados(id),
    para_empleado_id  INTEGER REFERENCES empleados(id),
    imprimir          INTEGER NOT NULL DEFAULT 0 CHECK (imprimir IN (0, 1)),
    creada_en         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    leida_en          TEXT,
    leida_por         INTEGER REFERENCES empleados(id)
  );
  CREATE INDEX notas_caja_pendientes ON notas_caja(leida_en) WHERE leida_en IS NULL;

  -- La nota impresa es un tipo de ticket nuevo ('nota'). Como en la 14, SQLite no deja ampliar el
  -- CHECK con ALTER: se reconstruye la tabla igual, pero ya sin lista cerrada de tipos (la plantilla
  -- de cada tipo los valida al imprimir), para que el siguiente tipo no pida otra reconstrucción.
  CREATE TABLE trabajos_impresion_nueva (
    id                    INTEGER PRIMARY KEY,
    tipo                  TEXT    NOT NULL CHECK (tipo <> ''),
    comanda_id            INTEGER REFERENCES comandas(id),
    contenido             TEXT    NOT NULL,
    estado                TEXT    NOT NULL DEFAULT 'pendiente'
                          CHECK (estado IN ('pendiente', 'imprimiendo', 'impreso', 'fallido')),
    intentos              INTEGER NOT NULL DEFAULT 0,
    ultimo_error          TEXT,
    siguiente_intento_en  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    creado_en             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    impreso_en            TEXT,
    posible_duplicado     INTEGER NOT NULL DEFAULT 0 CHECK (posible_duplicado IN (0, 1))
  );
  INSERT INTO trabajos_impresion_nueva
    SELECT id, tipo, comanda_id, contenido, estado, intentos, ultimo_error, siguiente_intento_en, creado_en, impreso_en, posible_duplicado
    FROM trabajos_impresion;
  DROP TABLE trabajos_impresion;
  ALTER TABLE trabajos_impresion_nueva RENAME TO trabajos_impresion;
  CREATE INDEX trabajos_impresion_cola ON trabajos_impresion(estado, siguiente_intento_en);
  CREATE INDEX trabajos_impresion_comanda ON trabajos_impresion(comanda_id, tipo) WHERE comanda_id IS NOT NULL;
  CREATE INDEX trabajos_impresion_tipo_creado ON trabajos_impresion(tipo, creado_en);
  `,

  // 22 — avisos desde /backstage a cualquier pantalla (meseros, caja, cocina, admin; todos o
  // algunos) y/o a las impresoras que se elijan. Cada persona da su propio "Enterado".
  // Reemplaza a notas_caja: sus notas pasan aquí con el mismo número; la tabla vieja se queda
  // (sólo la usa la versión anterior).
  `
  CREATE TABLE avisos (
    id              INTEGER PRIMARY KEY,
    texto           TEXT    NOT NULL,
    de_empleado_id  INTEGER NOT NULL REFERENCES empleados(id),
    -- "todos los meseros, Caja Prueba": como se eligió, para mostrarlo e imprimirlo
    para_texto      TEXT    NOT NULL DEFAULT '',
    -- JSON: en qué impresoras salió, p. ej. ["cocina","caja"]
    impresoras      TEXT    NOT NULL DEFAULT '[]',
    creado_en       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  -- A quién le sale en pantalla, y cuándo dio "Enterado".
  CREATE TABLE aviso_destinos (
    aviso_id     INTEGER NOT NULL REFERENCES avisos(id),
    empleado_id  INTEGER NOT NULL REFERENCES empleados(id),
    leido_en     TEXT,
    PRIMARY KEY (aviso_id, empleado_id)
  );
  CREATE INDEX aviso_destinos_pendientes ON aviso_destinos(empleado_id) WHERE leido_en IS NULL;

  INSERT INTO avisos (id, texto, de_empleado_id, para_texto, impresoras, creado_en)
    SELECT n.id, n.texto, n.de_empleado_id, coalesce(p.nombre, 'caja'), CASE n.imprimir WHEN 1 THEN '["caja"]' ELSE '[]' END, n.creada_en
    FROM notas_caja n LEFT JOIN empleados p ON p.id = n.para_empleado_id;
  -- "Todas las cajas" eran quienes entran a Caja; con una que la leyera, quedó leída para todos.
  INSERT INTO aviso_destinos (aviso_id, empleado_id, leido_en)
    SELECT n.id, e.id, n.leida_en
    FROM notas_caja n
    JOIN empleados e ON e.id = n.para_empleado_id OR (n.para_empleado_id IS NULL AND e.activo = 1 AND e.rol IN ('caja', 'admin'));
  `,

  // 23 — combos: un platillo que trae otros (lib/combos.ts). El Combo del menú de Rústico ya queda
  // armado (pizza clásica grande a elegir, alitas y hamburguesa clásica); en otro menú no agrega nada.
  `
  CREATE TABLE combo_platillos (
    id           INTEGER PRIMARY KEY,
    combo_id     INTEGER NOT NULL REFERENCES productos(id),
    producto_id  INTEGER NOT NULL REFERENCES productos(id),
    cantidad     INTEGER NOT NULL DEFAULT 1 CHECK (cantidad > 0),
    -- Sólo va si en el combo se eligió esta opción ("Peperoni"); NULL = siempre
    opcion_id    INTEGER REFERENCES opciones(id),
    -- JSON: opciones ya decididas del platillo, p. ej. [Grande]
    fijas        TEXT    NOT NULL DEFAULT '[]',
    orden        INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX combo_platillos_combo ON combo_platillos(combo_id);
  CREATE INDEX combo_platillos_producto ON combo_platillos(producto_id);

  INSERT INTO combo_platillos (combo_id, producto_id, opcion_id, fijas, orden)
    SELECT combo.id, p.id, o.id, json_array(t.id), 0
    FROM productos combo
    JOIN producto_grupos pg ON pg.producto_id = combo.id
    JOIN grupos_opciones g ON g.id = pg.grupo_id AND g.codigo = 'pizza-combo'
    JOIN opciones o ON o.grupo_id = g.id
    JOIN productos p ON p.activo = 1 AND p.codigo = CASE o.nombre
      WHEN 'Peperoni' THEN 'PZC-PEP' WHEN 'Hawaiana' THEN 'PZC-HAW' WHEN 'Margarita' THEN 'PZC-MAR' WHEN 'Carnes frías' THEN 'PZC-CFR' END
    JOIN grupos_opciones tg ON tg.codigo = 'tamano-pizza'
    JOIN opciones t ON t.grupo_id = tg.id AND t.nombre = 'Grande'
    WHERE combo.codigo = 'CMB-1' ORDER BY o.orden, o.id;
  INSERT INTO combo_platillos (combo_id, producto_id, orden)
    SELECT combo.id, p.id, CASE p.codigo WHEN 'ALI-ALI' THEN 1 ELSE 2 END
    FROM productos combo JOIN productos p ON p.codigo IN ('ALI-ALI', 'HAM-CLA') AND p.activo = 1
    WHERE combo.codigo = 'CMB-1';
  `,

  // 24 — en el Combo se puede cambiar la pizza clásica por una especial (+$50) y la hamburguesa
  // clásica por otra (+$50); éstas con nombre completo, porque hay pizza y hamburguesa hawaiana. Sólo si el combo sigue como lo dejó la 23; lo cambiado en Admin se respeta.
  `
  CREATE TEMP TABLE m24_combo AS
    SELECT combo.id AS combo_id, g.id AS grupo_id,
           (SELECT cp.fijas FROM combo_platillos cp JOIN productos p ON p.id = cp.producto_id
            WHERE cp.combo_id = combo.id AND p.codigo LIKE 'PZC-%' ORDER BY cp.id LIMIT 1) AS fijas
    FROM productos combo
    JOIN producto_grupos pg ON pg.producto_id = combo.id
    JOIN grupos_opciones g ON g.id = pg.grupo_id AND g.codigo = 'pizza-combo'
    WHERE combo.codigo = 'CMB-1'
      AND EXISTS (SELECT 1 FROM combo_platillos cp JOIN productos p ON p.id = cp.producto_id WHERE cp.combo_id = combo.id AND p.codigo LIKE 'PZC-%')
      AND EXISTS (SELECT 1 FROM combo_platillos cp JOIN productos p ON p.id = cp.producto_id WHERE cp.combo_id = combo.id AND p.codigo = 'HAM-CLA' AND cp.opcion_id IS NULL);
  CREATE TEMP TABLE m24_opciones (codigo TEXT, nombre TEXT, extra INTEGER, orden INTEGER);
  INSERT INTO m24_opciones VALUES
    ('PZE-4QS', '4 quesos', 5000, 10),
    ('PZE-ARR', 'Arrachera', 5000, 11),
    ('PZE-MEX', 'Mexicana', 5000, 12),
    ('PZE-BON', 'Boneless', 5000, 13),
    ('PZE-CAR', 'Carbonara', 5000, 14),
    ('PZE-PAS', 'Pastor', 5000, 15),
    ('PZE-CAM', 'Camarón', 5000, 16),
    ('HAM-CLA', 'Hamburguesa clásica', 0, 0),
    ('HAM-POL', 'Hamburguesa de pollo', 5000, 1),
    ('HAM-HAW', 'Hamburguesa hawaiana', 5000, 2),
    ('HAM-MEX', 'Hamburguesa mexicana', 5000, 3),
    ('HAM-ALE', 'Hamburguesa alemana', 5000, 4),
    ('HAM-SUP', 'Hamburguesa suprema', 5000, 5);

  INSERT INTO opciones (grupo_id, nombre, precio_extra_centavos, orden)
    SELECT m.grupo_id, o.nombre, o.extra, o.orden
    FROM m24_combo m JOIN m24_opciones o ON o.codigo LIKE 'PZE-%'
    JOIN productos p ON p.codigo = o.codigo AND p.activo = 1
    WHERE NOT EXISTS (SELECT 1 FROM opciones x WHERE x.grupo_id = m.grupo_id AND x.nombre = o.nombre)
    ORDER BY o.orden;
  INSERT INTO combo_platillos (combo_id, producto_id, opcion_id, fijas, orden)
    SELECT m.combo_id, p.id, x.id, m.fijas, 0
    FROM m24_combo m JOIN m24_opciones o ON o.codigo LIKE 'PZE-%'
    JOIN productos p ON p.codigo = o.codigo AND p.activo = 1
    JOIN opciones x ON x.grupo_id = m.grupo_id AND x.nombre = o.nombre
    WHERE NOT EXISTS (SELECT 1 FROM combo_platillos cp WHERE cp.combo_id = m.combo_id AND cp.opcion_id = x.id)
    ORDER BY o.orden;
  UPDATE grupos_opciones SET nombre = 'Pizza' WHERE nombre = 'Pizza clásica' AND id IN (SELECT grupo_id FROM m24_combo);

  INSERT INTO grupos_opciones (codigo, nombre, minimo, maximo)
    SELECT 'hamburguesa-combo', 'Hamburguesa', 1, 1 FROM m24_combo;
  INSERT INTO opciones (grupo_id, nombre, precio_extra_centavos, orden)
    SELECT g.id, o.nombre, o.extra, o.orden
    FROM grupos_opciones g JOIN m24_opciones o ON o.codigo LIKE 'HAM-%'
    JOIN productos p ON p.codigo = o.codigo AND p.activo = 1
    WHERE g.codigo = 'hamburguesa-combo' ORDER BY o.orden;
  INSERT INTO producto_grupos (producto_id, grupo_id, orden)
    SELECT m.combo_id, g.id, (SELECT max(orden) + 1 FROM producto_grupos WHERE producto_id = m.combo_id)
    FROM m24_combo m JOIN grupos_opciones g ON g.codigo = 'hamburguesa-combo';
  DELETE FROM combo_platillos WHERE opcion_id IS NULL
    AND combo_id IN (SELECT combo_id FROM m24_combo) AND producto_id = (SELECT id FROM productos WHERE codigo = 'HAM-CLA');
  INSERT INTO combo_platillos (combo_id, producto_id, opcion_id, orden)
    SELECT m.combo_id, p.id, x.id, 2
    FROM m24_combo m JOIN m24_opciones o ON o.codigo LIKE 'HAM-%'
    JOIN productos p ON p.codigo = o.codigo
    JOIN grupos_opciones g ON g.codigo = 'hamburguesa-combo'
    JOIN opciones x ON x.grupo_id = g.id AND x.nombre = o.nombre
    ORDER BY o.orden;
  UPDATE productos SET descripcion = 'Pizza grande, orden de alitas y hamburguesa. Pizza u hamburguesa especial: +$50 cada una'
    WHERE descripcion = 'Pizza clásica grande, orden de alitas y hamburguesa clásica' AND id IN (SELECT combo_id FROM m24_combo);
  DROP TABLE m24_opciones;
  DROP TABLE m24_combo;
  `,

  // 25 — un platillo puede cobrar distinto una opción: "Clásica +$15" no sube el combo. Y los dos
  // combos que Rústico hizo en Admin quedan armados: hamburguesa clásica sin costo, las demás +$50.
  `
  CREATE TABLE producto_opcion_extra (
    producto_id     INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    opcion_id       INTEGER NOT NULL REFERENCES opciones(id) ON DELETE CASCADE,
    extra_centavos  INTEGER NOT NULL CHECK (extra_centavos >= 0),
    PRIMARY KEY (producto_id, opcion_id)
  );

  CREATE TEMP TABLE m25_combo AS
    SELECT id FROM productos
    WHERE ((codigo = 'P95' AND nombre = 'Combo rústico') OR (codigo = 'P96' AND nombre = 'Combo rústico especial'))
      AND NOT EXISTS (SELECT 1 FROM combo_platillos WHERE combo_id = productos.id);
  CREATE TEMP TABLE m25_hamburguesa AS
    SELECT DISTINCT o.id AS opcion_id, o.nombre,
           (SELECT p.id FROM productos p WHERE p.activo = 1
              AND lower(p.nombre) IN ('hamburguesa ' || lower(o.nombre), 'hamburguesa de ' || lower(o.nombre)) ORDER BY p.id LIMIT 1) AS producto_id
    FROM m25_combo c JOIN producto_grupos pg ON pg.producto_id = c.id
    JOIN grupos_opciones g ON g.id = pg.grupo_id AND g.nombre = 'Hamburguesas'
    JOIN opciones o ON o.grupo_id = g.id;

  INSERT INTO producto_opcion_extra (producto_id, opcion_id, extra_centavos)
    SELECT c.id, h.opcion_id, CASE h.nombre WHEN 'Clásica' THEN 0 ELSE 5000 END
    FROM m25_combo c JOIN producto_grupos pg ON pg.producto_id = c.id
    JOIN opciones o ON o.grupo_id = pg.grupo_id JOIN m25_hamburguesa h ON h.opcion_id = o.id;
  -- El combo especial ya trae la pizza especial en su precio.
  INSERT INTO producto_opcion_extra (producto_id, opcion_id, extra_centavos)
    SELECT c.id, o.id, 0
    FROM m25_combo c JOIN productos p ON p.id = c.id AND p.codigo = 'P96'
    JOIN producto_grupos pg ON pg.producto_id = c.id
    JOIN grupos_opciones g ON g.id = pg.grupo_id AND g.nombre = 'Topings especiales'
    JOIN opciones o ON o.grupo_id = g.id AND o.precio_extra_centavos > 0;
  -- Y para pedir la pizza mitad clásica, mitad especial, le faltaban los clásicos.
  INSERT OR IGNORE INTO producto_grupos (producto_id, grupo_id, orden)
    SELECT c.id, pg.grupo_id, (SELECT max(orden) + 1 FROM producto_grupos WHERE producto_id = c.id)
    FROM m25_combo c JOIN productos p ON p.id = c.id AND p.codigo = 'P96'
    JOIN productos pizza ON pizza.codigo = 'P119' AND pizza.nombre = 'Pizza GR'
    JOIN producto_grupos pg ON pg.producto_id = pizza.id
    JOIN grupos_opciones g ON g.id = pg.grupo_id AND g.nombre = 'Topings clásicas';
  -- Estaban en "No hay" sólo dentro del combo; la hamburguesa sí se vende.
  UPDATE opciones SET activa = 1
    WHERE id IN (SELECT opcion_id FROM m25_hamburguesa WHERE producto_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM producto_grupos pg WHERE pg.grupo_id = opciones.grupo_id AND pg.producto_id NOT IN (SELECT id FROM m25_combo));

  INSERT INTO combo_platillos (combo_id, producto_id, orden)
    SELECT c.id, p.id, CASE p.codigo WHEN 'P119' THEN 0 ELSE 1 END
    FROM m25_combo c JOIN productos p ON p.activo = 1
      AND ((p.codigo = 'P119' AND p.nombre = 'Pizza GR') OR (p.codigo = 'P32' AND p.nombre = 'Alitas'))
    ORDER BY c.id, 3;
  INSERT INTO combo_platillos (combo_id, producto_id, opcion_id, orden)
    SELECT c.id, h.producto_id, h.opcion_id, 2
    FROM m25_combo c JOIN producto_grupos pg ON pg.producto_id = c.id
    JOIN opciones o ON o.grupo_id = pg.grupo_id JOIN m25_hamburguesa h ON h.opcion_id = o.id AND h.producto_id IS NOT NULL
    ORDER BY c.id, o.orden, o.id;
  DROP TABLE m25_hamburguesa;
  DROP TABLE m25_combo;
  `,

  // 26 — la 25 no reactivaba una opción de hamburguesa si su grupo también estaba en OTRO
  // platillo desactivado (el viejo "Hamburguesa" de antes de los combos, sin vender desde
  // entonces): en Rústico eso dejó sólo 2 de las 6 hamburguesas elegibles en el combo. Ya
  // armado en combo_platillos con un platillo que sí se vende, es que sí se puede elegir.
  `
  UPDATE opciones SET activa = 1
    WHERE activa = 0
      AND EXISTS (
        SELECT 1 FROM combo_platillos cp JOIN productos p ON p.id = cp.producto_id
        WHERE cp.opcion_id = opciones.id AND p.activo = 1 AND p.agotado = 0
      );
  `,

  // 27 — preparaciones: recetas que no se venden (carne de hamburguesa, salsas) y se usan en otras.
  // Unos días fue la 26 en main; IF NOT EXISTS por si alguna base la aplicó con ese número.
  /* sql */ `
  -- No tienen existencias: al vender se descuentan los insumos que llevan. "rinde" es cuánto sale
  -- de la tanda que describe su receta, en la unidad base.
  CREATE TABLE IF NOT EXISTS preparaciones (
    id        INTEGER PRIMARY KEY,
    nombre    TEXT NOT NULL UNIQUE COLLATE NOCASE,
    unidad    TEXT NOT NULL CHECK (unidad IN ('g', 'ml', 'pieza')),
    rinde     REAL NOT NULL CHECK (rinde > 0),
    creada_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  -- Lo que lleva la tanda: insumos u otras preparaciones (la carne puede llevar una salsa).
  CREATE TABLE IF NOT EXISTS preparacion_items (
    id              INTEGER PRIMARY KEY,
    preparacion_id  INTEGER NOT NULL REFERENCES preparaciones(id) ON DELETE CASCADE,
    insumo_id       INTEGER REFERENCES insumos(id),
    usa_id          INTEGER REFERENCES preparaciones(id),
    cantidad        REAL NOT NULL CHECK (cantidad > 0),
    CHECK ((insumo_id IS NULL) <> (usa_id IS NULL)),
    UNIQUE (preparacion_id, insumo_id),
    UNIQUE (preparacion_id, usa_id)
  );
  -- Preparaciones en la receta de un platillo o de una opción. En CASCADE: una versión anterior
  -- no conoce esta tabla y tiene que poder borrar el platillo.
  CREATE TABLE IF NOT EXISTS receta_preparaciones (
    id              INTEGER PRIMARY KEY,
    producto_id     INTEGER REFERENCES productos(id) ON DELETE CASCADE,
    opcion_id       INTEGER REFERENCES opciones(id) ON DELETE CASCADE,
    preparacion_id  INTEGER NOT NULL REFERENCES preparaciones(id),
    cantidad        REAL NOT NULL CHECK (cantidad <> 0),
    CHECK ((producto_id IS NULL) <> (opcion_id IS NULL)),
    CHECK (producto_id IS NULL OR cantidad > 0),
    UNIQUE (producto_id, preparacion_id),
    UNIQUE (opcion_id, preparacion_id)
  );
  `,

  // 28 — desde cuándo valen las recetas de hoy, por insumo: para comparar recetas contra conteos
  // sólo sirve lo que se vendió con la receta actual. Lo de antes de esta versión no se sabe.
  /* sql */ `
  ALTER TABLE insumos ADD COLUMN receta_cambio_en TEXT;
  UPDATE insumos SET receta_cambio_en = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
  `,
];

/**
 * Aplica las migraciones pendientes, cada una en su transacción.
 * @param {import("better-sqlite3").Database} db
 * @param {(msg: string) => void} [log]
 */
export function migrar(db, log = console.log) {
  const actual = /** @type {number} */ (db.pragma("user_version", { simple: true }));
  for (let v = actual; v < migraciones.length; v++) {
    db.transaction(() => {
      db.exec(migraciones[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
    log(`[db] migración ${v + 1} aplicada`);
  }
}
