# Comandas · Rústico Grill House

Sistema de comandas para el restaurante: los meseros toman pedidos en el celular, cocina los ve en pantalla y salen impresos, caja cobra y hace el corte. Corre en una computadora del local; los teléfonos entran por la WiFi. No depende de internet.

| Pantalla | Dirección | Quién |
| --- | --- | --- |
| Mesero | `/mesero` | meseros, caja, admin |
| Cocina | `/cocina` | pantalla fija en cocina (para tocar botones: cocina, caja o admin) |
| Caja | `/caja` | caja, admin |
| Admin | `/admin` | admin: reportes, menú, agotados, mesas, empleados, inventario |

## Lo que se necesita

- Una computadora con **Linux** (Ubuntu, Debian o Mint) que se quede prendida durante el servicio, conectada al mismo router que la WiFi de los teléfonos.
- **IP fija** para esa computadora: en el router, "reservar IP" (DHCP reservation) para ella. Si la IP cambia, los teléfonos no la encuentran.
- **Node.js 20 o más nuevo** (`node -v`).
- La impresora térmica de 80 mm conectada por red (puerto 9100), también con IP fija.

## Instalar (una vez)

```bash
git clone <repositorio> rustico
cd rustico
bash deploy/instalar.sh
```

El script instala dependencias, compila, crea `.env.production` (a partir de `.env.example`) y deja Comandas como servicio: arranca solo al prender la máquina y se reinicia si se cae. Al final muestra la dirección para los teléfonos, por ejemplo `http://192.168.1.50:3000`.

Después:

1. Edita `.env.production`: sobre todo `PRINTER_URL` con la IP de la impresora. Luego `sudo systemctl restart comandas`.
2. Crea el primer administrador: `npm run empleados -- agregar admin 1234 TuNombre`.
3. Carga el menú (sólo la primera vez; después se edita en Admin): `npm run menu -- cargar scripts/menu-rustico.json`.
4. Entra a `/admin` y da de alta a los demás empleados (meseros, cocina, caja) con su PIN.
5. En cada teléfono o pantalla abre la sección que le toca (por ejemplo `http://192.168.1.50:3000/mesero`) y "Agregar a pantalla de inicio" (o "Instalar app"). Cada sección se instala como app aparte, con su propio ícono y color: Mesero naranja, Cocina rojo, Caja verde, Admin negro. Los originales de los íconos están en `diseno/iconos/`; los tamaños que se sirven, en `public/iconos/`.

## Inventario de insumos

En Admin → Inventario:

- **Insumos**: lo que se compra (carne en g, refresco en pieza, aceite en ml). Cada compra suma al stock y actualiza el costo; la merma (lo que se tira) se registra con una nota. Si una compra se pagó con dinero del cajón, se marca así y queda como salida de efectivo del turno de caja.
- **Recetas**: cuánto de cada insumo lleva un platillo, y también las opciones (p. ej. "con arrachera" agrega 120 g de arrachera). Cada venta descuenta todo de las mismas existencias, así un insumo que comparten varios platillos se va gastando entre todos. Si se cancela antes de que cocina marque listo, se devuelve; después, no (ya se preparó).
- **Conteo**: se captura lo que hay de verdad; el sistema ajusta el stock y muestra cuánto faltó y cuánto vale.

Platillo sin receta = no descuenta nada (se puede ir armando poco a poco).

## Caja: descuentos y efectivo

- **Descuentos y cortesías**: un porcentaje a la cuenta, un monto fijo o un platillo gratis, siempre con motivo. Caja y admin los dan directo; un mesero, con el PIN de caja o admin. Sólo caja o admin los quitan, y sólo mientras la cuenta siga abierta. Una cortesía sigue descontando inventario. La comida del personal se pide en una mesa (p. ej. una mesa "Personal" dada de alta en Admin → Mesas), se le da 100 % con motivo "Personal" y se cierra sin cobrar.
- **Sacar o meter dinero** (pestaña Efectivo): pago a proveedor, gas, adelanto, más cambio… con motivo. No deja sacar más de lo que debe haber en el cajón.
- **Corte**: "Debe haber" ya resta las salidas y suma las entradas; el ticket las lista, junto con los descuentos y cortesías agrupados por motivo.

## Mover cuentas

Desde la mesa (mesero) o el detalle de la cuenta (caja), cualquiera menos cocina:

- **Pasar platillos** a otra cuenta abierta o a una cuenta aparte nueva, también piezas sueltas (1 de 3 cervezas). Lo pasado queda como "ronda pasada" que apunta a la comanda de cocina original; al marcar ésa lista, la pasada también. No se pasa un platillo con cortesía, ni si deja la cuenta pagada de más.
- **Cambiar de mesa**: la cuenta completa. Si la mesa nueva ya tiene cuenta, llega aparte con el nombre de su mesa anterior, o se junta.
- **Juntar cuentas**: rondas, pagos y descuentos pasan a una; la otra queda vacía y su mesa libre.

Si cocina tenía algo pendiente que ahora va a otra mesa, se imprime un aviso "CAMBIO DE MESA". Todo queda en la tabla `traspasos`.

## Reportes

Admin abre en **Reportes**: ventas de hoy, ayer, los últimos 7 días, el mes o las fechas que se elijan.

- Ventas (lo cobrado, sin propinas), cuentas, ticket promedio, propinas y cómo pagaron.
- Descuentos, cortesías, cancelaciones y pagos anulados.
- Ventas por día, a qué hora se pide, platillos más pedidos, lo que pidió cada mesero y los insumos que están en su mínimo.
- **Cortes de caja**: cada turno con lo que vendió y si cuadró; al tocarlo se ve el corte completo y se puede reimprimir.
- **Descargar para Excel** (CSV): pagos, cuentas, platillos vendidos, descuentos, cancelaciones, entradas y salidas de efectivo, y cortes.

El día del restaurante empieza a las 5:00 (`RESTAURANTE_INICIO_DIA` en `.env.production`): lo que se cobra a la 1 de la mañana cuenta para el día anterior.

## Si cocina no usa la pantalla

Nada espera a que cocina marque "Listo": se puede trabajar sólo con los tickets impresos. Una ronda sin marcar se da por servida sola cuando su cuenta ya se cobró y pasaron `COCINA_MINUTOS_SERVIDA` minutos (40 por defecto), o al día siguiente. Los avisos de CAMBIO DE MESA sólo llevan rondas de ese lapso. Al cancelar algo sin marcar, se pregunta si ya se había preparado, para saber si los insumos regresan al inventario. Sin `PRINTER_URL`, caja, admin y el mesero avisan que no hay impresora.

## Respaldos

Se hacen solos:

- **Cada hora**, si hubo cambios (timer `comandas-respaldo`).
- **En cada corte de caja**.

Quedan en `data/respaldos/`: todos los de las últimas 48 horas y, de ahí para atrás, uno por día durante 90 días. Cada respaldo se verifica antes de guardarse.

**Copia fuera de la máquina (recomendado):** si el disco se muere, los respaldos del mismo disco se mueren con él. Pon en `.env.production` una carpeta en otro disco, por ejemplo una memoria USB que se quede conectada o una carpeta sincronizada con la nube:

```
RESPALDO_COPIA=/media/usuario/RESPALDOS
```

Si la memoria no está conectada, el respaldo normal se hace igual y el aviso queda en `journalctl -u comandas-respaldo`.

```bash
npm run respaldo                 # respaldar ahora
npm run respaldo -- lista        # ver los que hay
```

### Restaurar un respaldo

```bash
sudo systemctl stop comandas
npm run respaldo -- lista
npm run respaldo -- restaurar comandas-2026-12-02_230500-corte.db
sudo systemctl start comandas
```

Antes de restaurar se guarda la base actual como respaldo `-previo`, por si acaso. Si el servidor sigue corriendo, el comando se niega.

## Actualizar a una versión nueva

```bash
bash deploy/actualizar.sh
```

Respalda, baja los cambios, compila y reinicia. Mejor hacerlo con el local cerrado; las cuentas abiertas y los tickets pendientes se conservan.

## HTTPS (opcional)

Funciona sin HTTPS. Con HTTPS la app se instala en el teléfono como aplicación de pantalla completa y el PIN no viaja en claro por la WiFi. Se pone [Caddy](https://caddyserver.com) delante:

1. `sudo apt install caddy`
2. En `deploy/Caddyfile` cambia `192.168.1.50` por la IP del servidor; luego `sudo cp deploy/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy`.
3. En `.env.production` pon `HOST=127.0.0.1` y `sudo systemctl restart comandas` (así sólo se entra por Caddy).
4. En cada teléfono, una vez: abre `http://IP/certificado` y descarga el certificado.
   - **Android:** Ajustes → Seguridad → Cifrado y credenciales → Instalar certificado → Certificado de CA.
   - **iPhone:** Ajustes → Perfil descargado → Instalar; luego Ajustes → General → Información → Ajustes de confianza de certificados → activarlo.
5. Desde entonces se entra por `https://IP` (sin `:3000`).

## Cuando algo falla

| Pasa esto | Haz esto |
| --- | --- |
| No imprime | Los tickets esperan en cola y salen solos cuando la impresora vuelve. Revisa que esté prendida, con papel y en red. Las pantallas muestran un aviso mientras tanto. |
| Los teléfonos no conectan | ¿Misma WiFi? ¿Cambió la IP del servidor? `sudo systemctl status comandas` |
| Ver qué pasó | `journalctl -u comandas -n 100` (o `-f` para verlo en vivo) |
| Reiniciar | `sudo systemctl restart comandas` |
| Alguien olvidó su PIN | Admin → Empleados → cambiar PIN |
| PIN bloqueado (5 intentos fallidos) | Se desbloquea solo a los 5 minutos |

## Configuración

Todo en `.env.production` (ver [.env.example](.env.example)): puerto, impresora (`PRINTER_URL`, `PRINTER_WIDTH`, `PRINTER_CHARSET`), nombre del restaurante para los tickets, zona horaria, hora en que empieza el día para los reportes, ruta de la base y carpetas de respaldo.

## Desarrollo

```bash
npm install
npm run dev            # http://localhost:3000; sin PRINTER_URL los tickets salen en la consola
npm run lint
npm run build
npm run probar         # compila y corre pruebas/ contra un servidor con una base temporal
npm run impresora-falsa  # impresora de mentira en el puerto 9100; los tickets se ven en http://localhost:9101
```

- Sin la impresora a la mano: `npm run impresora-falsa` y arranca la app con `PRINTER_URL=tcp://127.0.0.1:9100`. Muestra cada ticket como saldría en el papel (letra grande, notas en negativo, ñ y acentos con la misma tabla `PRINTER_CHARSET`) y desde su página se puede apagar o dejarla sin papel para ver los avisos y la cola de reintentos.

- Las pruebas (`pruebas/*.test.mjs`, con `node --test`) no tocan `data/comandas.db`: `scripts/probar.mjs` crea una base nueva con empleados de prueba y el menú, levanta el servidor en el puerto 3299 y la borra al terminar. No se corren en el servidor del restaurante.

- Next.js 16 (App Router), React 19, Tailwind 4, SQLite con better-sqlite3 (`data/comandas.db`, no se sube a git).
- Migraciones en `lib/db/migraciones.mjs`: nunca edites una ya aplicada; agrega una nueva al final.
- Tiempo real por Server-Sent Events (`/api/eventos`); cola de impresión persistente en la base (`lib/impresion/`).
- Precios y totales siempre se calculan en el servidor; los teléfonos nunca hablan con la impresora.
