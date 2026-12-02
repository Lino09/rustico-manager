// Migraciones simples: cada entrada se aplica una sola vez, en orden.
// La versión aplicada se guarda en `PRAGMA user_version`.
// Nunca edites una migración ya aplicada: agrega una nueva al final.

export const migraciones: string[] = [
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
];
