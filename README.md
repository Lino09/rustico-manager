# Comandas · Rústico Grill House

Sistema de comandas para el restaurante: los meseros toman pedidos en el celular, cocina los ve en pantalla y salen impresos, caja cobra y hace el corte. Corre en una computadora del local; los teléfonos entran por la WiFi. No depende de internet.

| Pantalla | Dirección | Quién |
| --- | --- | --- |
| Mesero | `/mesero` | meseros, caja, admin |
| Cocina | `/cocina` | pantalla fija en cocina; se entra una vez con el PIN de cocina (dura 30 días) |
| Caja | `/caja` | caja, admin |
| Admin | `/admin` | admin: reportes, menú, agotados, mesas, empleados, inventario |

## Lo que se necesita

- Una computadora con **Linux** (Ubuntu, Debian o Mint) que se quede prendida durante el servicio, conectada al mismo router que la WiFi de los teléfonos.
- **IP fija** para esa computadora: en el router, "reservar IP" (DHCP reservation) para ella. Si la IP cambia, los teléfonos no la encuentran.
- **Node.js 20 o más nuevo** (`node -v`).
- La impresora térmica de 80 mm conectada por red (puerto 9100), también con IP fija.
- **WiFi aparte para clientes** (red de invitados con aislamiento, casi todos los routers la traen): los teléfonos del personal en una red y los clientes en otra, sin acceso a la computadora de Comandas. Si la WiFi se comparte con clientes, cualquiera en ella llega a la pantalla de PIN.

## Instalar (una vez)

```bash
git clone <repositorio> rustico
cd rustico
bash deploy/instalar.sh
```

El script instala dependencias, compila, crea `.env.production` (a partir de `.env.example`) y deja Comandas como servicio: arranca solo al prender la máquina y se reinicia si se cae. También bloquea la suspensión y hace que cerrar la tapa no duerma la laptop (eso último vale desde el siguiente reinicio de la máquina). Al final muestra la dirección para los teléfonos, por ejemplo `http://192.168.1.50:3000`.

Cómo queda la carpeta:

```
rustico/
  data/                 la base y los respaldos: ninguna versión los toca
  .env.production       la configuración
  versiones/<commit>/   cada versión compilada (se guardan las últimas 3)
  actual -> versiones/… de aquí corre el servicio
```

Después:

1. Conecta la impresora y pon su IP en `.env.production` (paso a paso en [Conectar las impresoras](#conectar-las-impresoras)).
2. Crea el primer administrador: `npm run empleados -- agregar admin 123456 TuNombre` (el PIN es de 6 números).
3. Carga el menú (sólo la primera vez; después se edita en Admin): `npm run menu -- cargar scripts/menu-rustico.json`.
4. Entra a `/admin` y da de alta a los demás empleados (meseros, cocina, caja) con su PIN.
5. Revisa que todo esté listo: `npm run revisar` (ver abajo).
6. En cada teléfono o pantalla abre la sección que le toca (por ejemplo `http://192.168.1.50:3000/mesero`) y "Agregar a pantalla de inicio" (o "Instalar app"). Cada sección se instala como app aparte, con su propio ícono y color: Mesero naranja, Cocina rojo, Caja verde, Admin negro. En un aparato que usan varias personas conviene instalar mejor la página principal (`http://192.168.1.50:3000`): queda como **Rústico**, con el logo en neón, y desde ahí se entra a cualquier sección. La misma página dice cómo instalarla en ese aparato. Los originales de los íconos están en `diseno/iconos/`; los tamaños que se sirven, en `public/iconos/`.
7. Antes de usarlo con clientes, haz un servicio de prueba siguiendo [PRIMER-SERVICIO.md](PRIMER-SERVICIO.md).

## Inventario de insumos

En Admin → Inventario:

- **Insumos**: lo que se compra (carne en g, refresco en pieza, aceite en ml). Cada compra suma al stock y actualiza el costo; la merma (lo que se tira) se registra con una nota. La unidad (peso, volumen o piezas) se puede corregir después, en el insumo o tocándola en el conteo (también desde cocina): lo que hay, el mínimo y el costo conservan su número ("48 kg" pasa a "48 pz") y las recetas también ("1 g" pasa a "1 pz"); conviene revisar las recetas y hacer un conteo.
- **Zonas del inventario** (carnes frías, pan, fruta y verdura…): en Insumos → Zonas se dan de alta y se ordenan como se recorren. Cada insumo se pone en su zona; la lista y el conteo (también en cocina) salen agrupados, con cuántos van contados por zona. Una zona con insumos no se puede ocultar. Si una compra se pagó con dinero del cajón, se marca así y queda como salida de efectivo del turno de caja.
- **Recetas**: cuánto de cada insumo lleva un platillo, y también las opciones (p. ej. "con arrachera" agrega 120 g de arrachera). Cada venta descuenta todo de las mismas existencias, así un insumo que comparten varios platillos se va gastando entre todos. Si se cancela antes de que cocina marque listo, se devuelve; después, no (ya se preparó).
- **Preparaciones** (en Recetas): lo que se hace en la cocina y no se vende solo, como la carne de hamburguesa o las salsas. El mesero no las ve. Se escribe la receta de una tanda y cuánto rinde ("5 kg" o "30 pz"), y luego se pone en los platillos u opciones ("Carne de hamburguesa 150 g"); una preparación puede llevar otra. No tienen existencias: cada venta descuenta los insumos que llevan, en proporción. Por eso, en el conteo, lo ya preparado que sigue en el refri cuenta como los ingredientes que lleva.
- **Conteo**: se captura lo que hay de verdad; el sistema ajusta el stock y muestra cuánto faltó y cuánto vale.
- **Comparar recetas con los conteos** (botón en Recetas): sólo cuando se pide, compara lo que las recetas dicen que se gastó con lo que de verdad se gastó entre conteos, y sugiere la cantidad de cada receta ("150 → 165 g"). No cambia nada hasta que se acepta, insumo por insumo. Necesita dos conteos después del último cambio de la receta (usa hasta los últimos 8 periodos). El ajuste se reparte parejo entre las recetas que llevan el insumo, porque un faltante no dice cuál platillo se pasó. No sugiere nada si la diferencia pasa de 50% (o es de menos de dos tercios), si unas veces falta y otras sobra, o si el insumo va por piezas; y avisa qué se vendió sin receta.

Platillo sin receta = no descuenta nada (se puede ir armando poco a poco).

## Combos

Un combo es un platillo que trae otros, a un solo precio. El de Rústico ($450) ya viene armado: pizza clásica **grande** a elegir, alitas con su salsa y hamburguesa clásica; una pizza especial o una hamburguesa especial suben $50 cada una. El mesero toca "Combo" y elige pizza, salsa y hamburguesa; en cocina (ticket y pantalla) sale cada platillo ("Pizza Hawaiana", "Alitas (BBQ)", "Hamburguesa clásica"; el tamaño no, porque siempre es grande) y el inventario descuenta la receta de cada uno. Si al combo se le captura receta propia, se descuenta ésa en lugar de las de sus platillos.

Se cambia, o se arma otro, en Admin → Platillos → el platillo → "¿Es un combo?": qué trae, si va siempre o sólo con cierta opción, y qué tamaño o salsa va fijo o lo elige el mesero (si esa opción tiene costo extra, se suma). 

Cada platillo puede cobrar distinto una opción (Admin → Platillos → el platillo → "Cuánto sube cada opción en este platillo"): "Clásica +$15" puede ir en $0 dentro del combo sin cambiar los demás platillos.

Si se agota una pizza, sólo ésa deja de poder elegirse; si se agota algo que va siempre, se agota el combo. Todo el combo sale en el ticket de cocina, también si trae una bebida. Un combo con opciones de costo extra sale como "Combo regular" o, si se eligió alguna de ésas, "Combo especial" (cocina, cuenta y ticket), con lo elegido y un solo precio. Si el platillo ya se llama "… especial", conserva su nombre. En reportes los dos cuentan como "Combo".

## Lo que incluye un platillo

En Admin → Categorías, cada categoría tiene **"+ Incluye…"**: ahí se eligen los platillos que van sin costo con cada uno de esa categoría (p. ej. Almuerzos incluye fruta y café). Al enviar a cocina, si la ronda trae algo de esa categoría, el mesero ve "¿Cuántos van?" con uno por platillo ya puesto y lo ajusta con − y +. Lo incluido va en $0, sale abajo de la comanda en "INCLUYE" (lo que es bebida, en el ticket de bebidas), no cuenta como persona y sí descuenta inventario; en la cuenta aparece como "incluido" y en reportes se ve cuántos se dieron. Sólo se puede incluir lo que la categoría tiene configurado y platillos sin opciones para elegir; pedido aparte se cobra normal.

## Caja: descuentos y efectivo

- **Descuentos y cortesías**: un porcentaje a la cuenta, un monto fijo o un platillo gratis, siempre con motivo. Caja y admin los dan directo; un mesero, con el PIN de caja o admin. Sólo caja o admin los quitan, y sólo mientras la cuenta siga abierta. Una cortesía sigue descontando inventario. La comida del personal se pide en una mesa (p. ej. una mesa "Personal" dada de alta en Admin → Mesas), se le da 100 % con motivo "Personal" y se cierra sin cobrar.
- **Sacar o meter dinero** (pestaña Efectivo): pago a proveedor, gas, adelanto, más cambio… con motivo. No deja sacar más de lo que debe haber en el cajón.
- **Turno de la mañana o de la tarde**: al abrir el turno sale una ventana para elegirlo. Mientras está abierto se puede poner o cambiar tocándolo arriba en caja (pide confirmar). Sale en el ticket de corte ("TURNO DE LA TARDE"), en el PDF del cierre y en los reportes.
- **Corte**: "Debe haber" ya resta las salidas y suma las entradas; el ticket las lista, junto con los descuentos y cortesías agrupados por motivo, el ticket promedio, las personas y el gasto por persona, y al final los insumos que están en su mínimo ("SE ESTA ACABANDO").
- **Personas**: opcional. Al mandar la primera ronda se propone con los platillos pedidos sin contar bebidas; el mesero lo cambia en "Ver pedido" ("—" si no sabe) y caja lo corrige en la cuenta. Sale en el corte y en los reportes como gasto por persona.
- **Esperar**: en cada platillo del pedido, "+ Esperar" agrega "- esperar" al final de la nota para que cocina lo prepare cuando el mesero avise.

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
- **Descargar PDF** del periodo: cifras, cómo pagaron, cortes de caja, ventas por día (por mes si son más de dos meses) y por hora, todos los platillos, meseros, lo que no se cobró con su detalle (descuentos, cancelaciones, pagos anulados), entradas y salidas de efectivo, cada cuenta cobrada (en periodos de hasta 7 días) e insumos en su mínimo. Al cerrar un turno se baja además el PDF del cierre.

El día del restaurante empieza a las 5:00 (`RESTAURANTE_INICIO_DIA` en `.env.production`): lo que se cobra a la 1 de la mañana cuenta para el día anterior.

## Historial

En Admin → **Historial** se elige un día (hoy, ayer o cualquier fecha) y salen las cuentas que se abrieron ese día, con buscador por mesa, nombre o mesero, y los cortes de caja. Al tocar una cuenta se ven todos sus tickets tal como salieron de la impresora y en el orden en que se mandaron: comandas y bebidas de cada ronda, cancelaciones, avisos de cambio de mesa, la cuenta y el comprobante. Cada uno dice a qué hora se imprimió y en qué impresora, o si no se pudo imprimir. También aparece cuándo se pasaron platillos o se juntó con otra cuenta, con un botón para abrir la otra. Se dibujan con lo que se guardó al imprimir; lo que se cobró sin imprimir la cuenta sale en el resumen de arriba. Nada se borra: se puede ver cualquier día desde que se instaló.

## Backstage: consultas y avisos

`http://IP:3000/backstage`, sólo para administradores (también hay un enlace en Admin, junto a tu nombre):

- **Consultas:** se escribe SQL y se ve el resultado en tabla o gráfica, o se baja en CSV. Hay atajos listos: comandas de las últimas 24 h, cuentas abiertas, tickets que no salieron, lo más vendido, cobrado por hora, cancelaciones, descuentos, la caja del turno, inventario bajo mínimo y empleados. Es **sólo lectura**: la base se abre de manera que nada la puede cambiar. Cada consulta corre aparte del servidor, con máximo 2,000 filas y 15 segundos: una consulta pesada no frena a los meseros.
- **Visores:** en los resultados, los números de comanda, cuenta y ticket se pueden tocar. Abren la comanda o el ticket tal como se imprimió, o la cuenta completa como en Historial. Las horas salen en la del restaurante, y las columnas `_centavos`, en pesos ("Crudo" las muestra tal cual).
- **Avisos:** un mensaje que sale arriba, en amarillo, en la pantalla de las personas que elijas (meseros, caja, cocina o admin; un grupo entero o sólo algunos), hasta que cada quien toca "Enterado". También, o en lugar de eso, se puede imprimir en la impresora de cocina, en la de caja o en las dos. En backstage se ve quién ya lo leyó y a qué hora.

## Si cocina no usa la pantalla

Nada espera a que cocina marque "Listo": se puede trabajar sólo con los tickets impresos. Una ronda sin marcar se da por servida sola cuando su cuenta ya se cobró y pasaron `COCINA_MINUTOS_SERVIDA` minutos (40 por defecto), o al día siguiente. Los avisos de CAMBIO DE MESA sólo llevan rondas de ese lapso. Al cancelar algo sin marcar, se pregunta si ya se había preparado, para saber si los insumos regresan al inventario. Sin impresora puesta, caja, admin y el mesero avisan que no hay impresora.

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

## Antes de abrir: `npm run revisar`

```bash
npm run revisar
```

No cambia nada; sólo revisa y dice qué está bien (✔), qué conviene ver (⚠) y qué hay que arreglar antes de abrir (✖): que el servicio responda y arranque solo, que la máquina no se pueda dormir, que esté conectada a la corriente (y cómo está la batería), que la impresora conteste y tenga papel, que haya respaldos recientes y copia fuera de la máquina, espacio en disco y la hora.

## Saber desde fuera cómo está: bot de Telegram

Opcional. Le escribes "estado" al bot desde donde estés y la laptop contesta si funcionan el sistema, Caddy y las impresoras, si tiene corriente, cuánto disco queda y de cuándo es el último respaldo. También avisa sola cuando algo se cae (a la segunda falla seguida, en uno o dos minutos), cuando se compone y cuando la laptop se prende.

```bash
bash deploy/telegram.sh            # conectarlo: explica cómo crear el bot y pide su clave
bash deploy/telegram.sh quitar     # apagarlo y borrar la clave
journalctl -u comandas-vigia -n 30 # qué ha pasado
```

- No abre nada a internet: la laptop le pregunta a Telegram si hay mensajes. Sólo contesta al teléfono que se conectó, sólo informa, y nunca manda ventas, empleados ni PIN.
- "Impresora sin fallas" es lo último que supo Comandas al imprimir; una impresora apagada se nota hasta el siguiente ticket.
- **Si no contesta**, la laptop está apagada o sin internet, y así tampoco puede avisar. Para enterarte de eso: crea una revisión en healthchecks.io (periodo de 5 minutos), pon su dirección en `VIGIA_PING_URL` (`.env.production`) y corre `sudo systemctl restart comandas-vigia`.
- La clave del bot es como una contraseña. Si alguien la vio: `/revoke` en @BotFather y `bash deploy/telegram.sh` otra vez.

## Actualizar a una versión nueva

Se actualiza **solo**. Cada 15 minutos la laptop revisa si hay una versión nueva en GitHub. Si la hay, la compila aparte mientras el servicio sigue normal, y cambia a ella cuando el local está quieto: sin cuentas abiertas y sin pedidos ni cobros en los últimos 20 minutos. Una cuenta que se quedó abierta por olvido no la frena: de 3 a 6 de la mañana basta con los 20 minutos sin movimiento. No hace falta abrir nada a internet: la laptop es la que pregunta.

```bash
journalctl -u comandas-actualizar -n 30          # qué hizo las últimas veces
sudo systemctl start comandas-actualizar         # buscar ahora (cambia sólo si está quieto)
bash deploy/actualizar.sh                        # a mano: baja y cambia ya, aunque haya gente
bash deploy/actualizar.sh regresar               # vuelve a la versión anterior
sudo systemctl disable --now comandas-actualizar.timer   # apagar lo automático
```

Si una versión no compila o no arranca, se queda la anterior y esa versión no se vuelve a intentar sola; `npm run revisar` lo avisa. La siguiente versión que se publique sí entra.

**Varios restaurantes:** cada uno sigue la rama `main`, salvo que su `.env.production` diga otra (`ACTUALIZAR_RAMA=estable`). Así uno prueba primero lo nuevo y los demás lo reciben cuando se pasa a `estable` (`git push origin main:estable`).

Instalaciones de antes de esto: corre una vez `bash deploy/instalar.sh` (con el local cerrado) para que queden el timer y el permiso de reiniciar.

La versión nueva se compila en su propia carpeta mientras la actual sigue atendiendo; si no compila, no pasa nada. Luego hace un respaldo, cambia y reinicia: unos segundos de "Sin conexión" en los teléfonos, que reenvían solos. Si la nueva no responde, regresa sola a la anterior. A mano, mejor hacerlo con el local cerrado. Las cuentas abiertas y los tickets pendientes se conservan.

Las pantallas que estaban abiertas (teléfonos de meseros, cocina, caja, admin) se dan cuenta de que hay versión nueva al reconectar: muestran "Hay una versión nueva del sistema" y se recargan solas en cuanto nadie las toca 30 segundos (o al tocar el aviso). El pedido a medias no se pierde.

Regla para quien programa: los cambios a la base sólo **agregan** (tablas, columnas), nunca borran ni renombran. Así una versión anterior sigue funcionando con la base de una más nueva y `regresar` siempre es seguro.

## HTTPS: apps a pantalla completa

Funciona sin HTTPS, pero así Chrome marca la página como "No seguro": las apps instaladas abren **con la barra de dirección** (el truco de `chrome://flags` deja instalar, no quita la barra) y el PIN viaja sin cifrar por la WiFi. Con HTTPS abren a pantalla completa. Se pone [Caddy](https://caddyserver.com) delante con su propia autoridad de certificados; no hace falta dominio ni internet.

`http://IP:3000` **sigue funcionando igual**: HTTPS se agrega al lado, y cada aparato pasa cuando se pueda (los que no tengan el certificado siguen como siempre). Por eso se puede hacer de a poco, aunque mejor con el local cerrado (unos 5 min por aparato). Un aparato puede tener abiertas las dos direcciones sin problema: cada una guarda su propia sesión.

1. La IP de la laptop tiene que ser fija: resérvala en el router (ver "Conectar las impresoras" → reserva de DHCP). El certificado vale sólo para esa IP.
2. En la laptop, desde la carpeta del proyecto: `bash deploy/https.sh` (con varias IP: `bash deploy/https.sh 192.168.1.50`). Instala Caddy, lo configura y comprueba que se pueda entrar como lo haría un teléfono, sin reiniciar Comandas ni cortar a nadie. Al final imprime los pasos para los aparatos.
3. En cada teléfono y tablet que quieras a pantalla completa, una vez:
   1. Abre `http://IP/certificado` (con http, sin la s): se baja `rustico-certificado.crt`.
   2. Instálalo como **autoridad**:
      - **Android:** Ajustes → Seguridad → Más ajustes → Cifrado y credenciales → Instalar un certificado → **Certificado de CA** (no "VPN y apps" ni "Wi-Fi") → el archivo de Descargas. Pide tener bloqueo de pantalla.
      - **iPhone:** Ajustes → Perfil descargado → Instalar; luego Ajustes → General → Información → Ajustes de confianza de certificados → activarlo.
   3. Cierra Chrome del todo (Ajustes → Apps → Chrome → Forzar detención) para que tome el certificado.
   4. **Borra** las apps instaladas desde `http://…:3000`: son de la dirección vieja y seguirán abriendo con barra.
   5. Abre `https://IP/caja` (o `/mesero`, `/cocina`, o `https://IP` para la principal). Debe salir el candado, sin "No seguro"; luego ⋮ → **Instalar app**.
4. `npm run revisar` dice si se entra bien por HTTPS (y avisa si la IP cambió o Caddy se apagó).
5. Opcional, cuando todos los aparatos ya estén por https: `bash deploy/https.sh --solo-https` cierra `http://IP:3000` para que el PIN nunca viaje sin cifrar (reinicia Comandas unos segundos). Correr `bash deploy/https.sh` sin la opción lo vuelve a abrir.

**Si después de instalar el certificado sigue la barra**, casi siempre es una de estas:
- La app se instaló antes, desde `http://IP:3000`: bórrala e instálala desde `https://IP`.
- Se entra por `https://IP:3000`: es sin `:3000`.
- El certificado quedó como "VPN y apps" o "Wi-Fi" en lugar de "Certificado de CA", o Chrome no se cerró después.
- Chrome sólo ofrece "Agregar a pantalla de inicio" y no "Instalar app": la página no está segura todavía (repite el paso 3).
- En versiones de antes de esto, `/certificado` hacía que Android intentara instalarlo directo, lo rechazaba y el archivo no quedaba en Descargas. Ya no pasa.

Para volver a como estaba: `bash deploy/https.sh quitar` (apaga Caddy; queda sólo `http://IP:3000`, y las apps instaladas por https hay que reinstalarlas).

## Si una tablet se pone lenta

La app ya se cuida sola: cada pantalla descarga sólo lo que cambia de lo que muestra, y una que lleva más de 12 horas abierta se recarga sola la primera vez que nadie la toca en 5 minutos. Si aun así la tablet va lenta, casi siempre es la tablet:

1. **Pestañas:** en Chrome, el cuadrito con el número (arriba) → ⋮ → "Cerrar todas las pestañas". En una tablet de uso diario se juntan decenas, y cada una come memoria. Abre luego la app desde su ícono.
2. **Datos del sitio:** Chrome → ⋮ → Configuración → Configuración de sitios → Todos los sitios → la dirección del sistema (`192.168.…`) → "Borrar datos". Hay que volver a entrar con el PIN; no se pierde nada, todo está en la computadora del local.
3. **Apps que no se usan:** desinstalarlas o desactivarlas, sobre todo las que corren en segundo plano (redes sociales, juegos, limpiadores).
4. **Ahorro de batería:** desactivarlo para Chrome (Ajustes → Apps → Chrome → Batería → Sin restricciones), si no Android lo frena.
5. **Reiniciarla** una vez por semana, y dejar libre al menos 1 GB de almacenamiento.

## Cuando algo falla

| Pasa esto | Haz esto |
| --- | --- |
| No imprime | Los tickets esperan en cola y salen solos cuando la impresora vuelve. Revisa que esté prendida, con papel y en red. Las pantallas muestran un aviso mientras tanto. |
| Los teléfonos no conectan | ¿Misma WiFi? ¿Cambió la IP del servidor? `sudo systemctl status comandas` |
| Ver qué pasó | `journalctl -u comandas -n 100` (o `-f` para verlo en vivo) |
| Reiniciar | `sudo systemctl restart comandas` |
| Alguien olvidó su PIN | Admin → Empleados → cambiar PIN |
| Cuenta bloqueada (5 PIN equivocados seguidos) | No se desbloquea sola. Admin muestra un aviso; en Admin → Empleados → "Desbloquear" (o ponerle PIN nuevo si no fue esa persona quien se equivocó). Quien ya estaba dentro sigue trabajando: se bloquea entrar, no las sesiones abiertas. |
| Se bloquearon todos los administradores | En la computadora de Comandas: `npm run empleados -- listar` y `npm run empleados -- desbloquear <número>` |
| La actualización salió mal | `bash deploy/actualizar.sh regresar` |

## Conectar las impresoras

Se hace en la computadora de Comandas, con la impresora conectada al router por cable de red. Si hay dos (cocina y caja), se repite para cada una.

### 1. Saber qué IP tiene

Con la impresora apagada y con papel, mantén presionado **FEED** y préndela; suelta cuando empiece a imprimir. Sale la hoja de prueba: en la parte de red viene su dirección, algo como `IP Address: 192.168.1.87`. Esa hoja también dice qué tablas de caracteres soporta (PC850, PC858…), útil si luego salen mal los acentos.

Compárala con la de la computadora (`hostname -I`):

- **Empiezan igual** (las dos `192.168.1.…`): bien, sigue.
- **No se parecen** (la impresora `192.168.123.100` y la computadora `192.168.0.15`): la impresora trae una IP de fábrica que no es de tu red y hay que cambiársela con la herramienta del fabricante. Las que toman la IP sola del router (DHCP) no tienen este problema.

Escribe la IP en una etiqueta pegada a la impresora, por ejemplo "Cocina · 192.168.1.87".

### 2. Fijarla en el router

Entra al router desde el navegador (casi siempre `192.168.1.1` o `192.168.0.1`; la contraseña suele venir en una etiqueta abajo del router) y busca **"Reserva de DHCP"**, "IP estática", "Asignación de direcciones" o "DHCP reservation". Ahí aparece la impresora entre los equipos conectados: resérvale su IP para que no cambie. Lo mismo para la computadora de Comandas, si no se hizo al instalar.

Si el módem no deja reservarla (algunos de Telmex dan error), ponle la IP fija en la propia impresora con el programa del fabricante. Que quede **fuera** del rango que reparte el módem: si reparte de la `.64` a la `.253`, sirve por ejemplo `192.168.1.50`. Así nunca choca con otro aparato.

### 3. Ponerla en Comandas

En Admin → **Impresoras**: escribe la IP de cocina y toca **Imprimir prueba**; si sale el papel donde debe, **Guardar**. Si hay otra en caja, enciende "¿Hay otra impresora en caja?" y haz lo mismo. No hay que reiniciar, y lo que estaba esperando sale en la impresora nueva.

También se pueden poner en `.env.production` (`PRINTER_URL` y `PRINTER_CAJA_URL`, y luego `sudo systemctl restart comandas`), pero lo guardado en Admin manda. La versión anterior a esta función sólo lee `.env.production`: si algún día se usa `bash deploy/actualizar.sh regresar`, revisa que ahí estén bien.

`npm run revisar` debe decir `✔ La impresora de cocina responde y tiene papel` (y la de caja, si hay). Para comprobar todo: pide algo desde un teléfono de mesero, y tiene que salir en cocina. Luego, en esa mesa, toca "Imprimir cuenta", que con dos impresoras sale en caja.

| Pasa esto | Revisa |
| --- | --- |
| `revisar` dice que no responde | Cable conectado al router, la IP exactamente como en la hoja de prueba, y que termine en `:9100` |
| Salen signos raros en vez de ñ o acentos | Prueba otra tabla en `PRINTER_CHARSET` (por ejemplo `PC858_EURO` o `WPC1252`), reinicia y pide algo. Para la de caja, `PRINTER_CAJA_CHARSET` |
| Dejó de imprimir otro día | ¿Cambió su IP? Saca la hoja de prueba: si no coincide con Admin → Impresoras, corrígela ahí y fíjala para que no vuelva a cambiar |

### Con dos impresoras

Cada impresora tiene su cola: si una se queda sin papel o se apaga, la otra sigue imprimiendo, y lo de la que falló espera hasta que vuelva (las cuentas no se pasan a cocina). Caja y Admin avisan cuál falla; el mesero, al imprimir una cuenta, ve que sale "en caja". `npm run revisar` revisa las dos. Con una sola, todo sale por ella.

## Configuración

Todo en `.env.production` (ver [.env.example](.env.example)): puerto, impresoras (`PRINTER_URL`, `PRINTER_CAJA_URL`, `PRINTER_WIDTH`, `PRINTER_CHARSET`), nombre del restaurante para los tickets, zona horaria, hora en que empieza el día para los reportes, ruta de la base y carpetas de respaldo.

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

- Las pruebas también cubren lo que pasa en un servicio de verdad: el servidor que se cae de golpe a media impresión, la impresora apagada o sin papel (`pruebas/reinicio.test.mjs`) y una actualización que no compila o no arranca (`pruebas/actualizar.test.mjs`, con un repositorio de git de mentira).

- Con volumen: `pruebas/carga.test.mjs` siembra dos meses de ventas (unas 7 mil cuentas, con descuentos) y revisa que caja, cocina, reportes, PDF e historial sigan rápidos y que los reportes cuadren con las cuentas completas. Para medir a mano con más datos, siembra una copia: `node pruebas/sembrar.mjs /tmp/prueba.db 365 120` (la base tiene que estar migrada y con empleados; se niega a sembrar `data/comandas.db`).

- Las pruebas (`pruebas/*.test.mjs`, con `node --test`) no tocan `data/comandas.db`: `scripts/probar.mjs` crea una base nueva con empleados de prueba y el menú, levanta el servidor en el puerto 3299 y la borra al terminar. No se corren en el servidor del restaurante.

- Next.js 16 (App Router), React 19, Tailwind 4, SQLite con better-sqlite3 (`data/comandas.db`, no se sube a git).
- Migraciones en `lib/db/migraciones.mjs`: nunca edites una ya aplicada; agrega una nueva al final.
- Tiempo real por Server-Sent Events (`/api/eventos`); cola de impresión persistente en la base (`lib/impresion/`).
- Precios y totales siempre se calculan en el servidor; los teléfonos nunca hablan con la impresora.
