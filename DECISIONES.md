# Decisiones del restaurante

Lo que el restaurante ya decidió y que no se ve en el código. Antes de proponer algo que lo contradiga, pregunta: puede haber cambiado.

## Propinas: fondo común, pagado del cajón

Las propinas son de todos los que trabajan en el turno, no del mesero que atendió. Se pagan en efectivo del cajón al cerrar, incluidas las que entraron con tarjeta o transferencia.

- En el corte: debe haber = fondo + ventas en efectivo + propinas en efectivo − todas las propinas.
- No repartir propinas por mesero en reportes ni tickets.
- El sistema no registra quién trabajó en el turno; el reparto entre N personas es sólo una ayuda en pantalla.

## Loyverse sólo se está probando

No es el sistema oficial: lo prueban en paralelo, igual que Comandas, y el restaurante funciona sin él. No hay nada que migrar ni que apagar.

- Sirve como lista de funciones que les gustan, no como requisito.
- No hablar de "bloqueantes para dejar Loyverse" ni comparar cortes contra Loyverse.

## Sin promociones fijas

No usan 2x1, happy hour ni paquetes por día u hora. Los descuentos se dan a mano, con motivo y con el nombre de quien autoriza.

- No construir un motor de promociones.
- Los combos del menú impreso no son promociones: son un platillo con precio fijo que trae otros (Admin → Platillos).
- Descuento = porcentaje o monto a la cuenta, o cortesía de un platillo.

## Las preparaciones se descuentan solas al vender

La carne de hamburguesa, las salsas y lo demás que se prepara y no se vende solo son "preparaciones" (Admin → Inventario → Recetas): el mesero no las ve. El restaurante eligió que se descuenten **al vender** (cada hamburguesa gasta su parte de carne molida, verduras y salsas) y no anotando cada tanda.

- No tienen existencias propias ni botón de "preparé una tanda". A cambio, lo ya preparado que está en el refri no aparece como tal en el conteo.

## Las recetas no se corrigen solas

El restaurante pidió que el sistema sugiera cambios a las recetas según los conteos, **sólo cuando lo pide** (Admin → Inventario → Recetas → "Comparar recetas con los conteos") y sin cambiar nada hasta aceptar.

- No calcularlo ni avisarlo solo, ni aplicar ajustes sin que alguien los acepte.

## El admin no se ve desde fuera del local

Se descartó entrar al admin desde casa: el sistema se queda dentro del local, sin exponerlo a internet. En su lugar, al cerrar el turno se descarga el **reporte del cierre en PDF** en el celular de quien hizo el corte, y desde Admin → Reportes cualquier admin lo baja estando en el local.

- No proponer VPN, túneles ni acceso remoto mientras siga en pie esta decisión.
- Excepción que sí se pidió (diciembre de 2026): un **bot de Telegram** (`deploy/telegram.sh`) que dice si el sistema, Caddy y las impresoras funcionan, y avisa si algo se cae. No abre puertos, sólo contesta a un teléfono, sólo informa y nunca manda ventas, empleados ni PIN. No agregarle comandos que cambien algo sin preguntar.
- Mandarlo por correo quedó como idea para después: necesitaría encolarse y reintentar como la impresión, porque el local puede no tener internet.

## Las actualizaciones se instalan solas (diciembre de 2026)

Para atender a más restaurantes sin ir a cada laptop a correr comandos. La laptop pregunta cada 15 minutos a GitHub si hay versión nueva: no se abre nada a internet, así que no contradice la decisión de arriba.

- Sólo cambia de versión cuando el local está quieto (sin cuentas abiertas y 20 minutos sin movimiento; de 3 a 6 a.m. basta lo segundo). Nunca a media orden.
- Rústico sigue `main` y recibe todo primero. Los restaurantes nuevos pueden seguir `estable`, que avanza cuando algo ya se probó en Rústico.
- Para apagarlo en un restaurante: `sudo systemctl disable --now comandas-actualizar.timer`.

## Backstage (diciembre de 2026)

`/backstage` es para el dueño o quien administra el sistema: consultas a la base, visores de comandas y avisos.

- Sólo administradores, dentro del local, igual que Admin: no se abre a internet.
- Las consultas no pueden cambiar nada (base en sólo lectura) y corren en otro proceso con tiempo límite, para no frenar el servicio.
- Un administrador ve **toda** la base, incluso los PIN guardados (cifrados con scrypt, pero de 6 dígitos). Quien entra a backstage ya puede cambiar PINs desde Admin; aun así, dar el rol de admin sólo a quien corresponde.
- Los avisos se mandan a personas, no a aparatos: le salen a quien tenga la sesión abierta, en cualquier pantalla. Cada quien da su propio "Enterado". A la impresora se manda aparte (cocina, caja o las dos), por si el aviso es para quien no está en una pantalla.

## PIN equivocado: se bloquea la cuenta hasta que un admin la desbloquee

La WiFi del local se comparte con los clientes, así que cualquiera en ella llega a la pantalla de PIN. Se decidió (diciembre de 2026):

- PIN de 6 dígitos para todo PIN nuevo o cambiado (los de 4 que ya existan siguen entrando).
- Al 5.º PIN equivocado seguido se bloquea **la cuenta**, no las sesiones: quien ya estaba dentro sigue trabajando. No se desbloquea con el tiempo; lo hace un admin (Admin → Empleados) o, si se bloquean todos los admins, el comando `npm run empleados -- desbloquear <id>` en la laptop.
- Admin muestra un aviso en cuanto alguien queda bloqueado.
- Ver las comandas también pide sesión (la lista y el canal en vivo): la pantalla de cocina entra una vez con su PIN, que dura 30 días. Al salir, cambiar el PIN o dar de baja a alguien, su canal en vivo se corta en segundos.
- El PIN y la sesión viajan sin cifrar por `http://`: en una WiFi que conocen los clientes se pueden capturar. Lo resuelven la red de invitados o HTTPS (Caddy, en el README); pendiente decidir cuál.
- Se recomendó una red de invitados aislada para los clientes en el router. Mientras no exista, el bloqueo es la defensa; alguien podría bloquear cuentas a propósito, y por eso las sesiones abiertas no se tocan.

## Pendiente: ¿en el local o en la nube?

Se les presentaron las dos opciones (diciembre de 2026). Depende de qué tan seguido se va el internet en el local:

- **En el local** (lo que hay hoy): una laptop con Ubuntu en la red del restaurante. Sin mensualidad y sin depender de internet. Falta un no-break y una memoria USB fija para los respaldos (`RESPALDO_COPIA`). Las actualizaciones se instalan por versiones y regresan solas si la nueva no arranca; `npm run revisar` dice si la máquina está lista para abrir.
- **En la nube**: un servidor de 2 GB en la Ciudad de México, con dominio y HTTPS real, y un internet de respaldo 4G (unos $450–600 al mes). La impresora necesitaría un puente en el local (túnel WireGuard desde la laptop) o una impresora con nube (Epson TM-m30III con Server Direct Print, Star TSP143IV con CloudPRNT). Antes de abrirlo a internet: límite de intentos de PIN por conexión y aparatos autorizados. Esto revertiría la decisión de arriba.

La impresora todavía no se compra: la recomendada para el local es la 3nStar RPT008 Ethernet (alternativa: Epson TM-T20III Ethernet; también sirve una genérica con puerto **Ethernet**; la Easytime POS895 lo muestra en sus fotos y se le preguntó al vendedor para confirmarlo. Nunca una sólo USB/Bluetooth/RJ11). Si van por la nube, conviene una de las que imprimen desde internet.

## Dos impresoras: cocina y caja

El sistema está listo para una segunda impresora en caja (diciembre de 2026; todavía no se decide comprarla). Comandas y avisos de cambio de mesa salen en cocina; cuentas y cortes, en caja. Sin la de caja, todo sale por la de cocina, como al principio.

- Si la de caja falla, las cuentas **esperan** en su cola y caja ve el aviso: no se mandan a la de cocina (alguien tendría que ir por ellas sin saberlo).
- Cada impresora tiene su cola: si una se apaga o se queda sin papel, la otra sigue.
