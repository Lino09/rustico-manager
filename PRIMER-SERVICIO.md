# Primer servicio de prueba

Lista para el día que Comandas se instala en el local, antes de usarlo con clientes. Se hace con el local cerrado, con un mesero, alguien de cocina y alguien de caja, y con los mismos teléfonos y la misma impresora que se van a usar. Calcula una hora y media.

Si algo de aquí falla, no se abre con Comandas ese día: se anota qué pasó y se arregla primero.

## 1. Instalar

- [ ] La laptop tiene IP fija (reservada en el router) y la impresora también (las dos, si hay una en caja).
- [ ] `bash deploy/instalar.sh` terminó sin errores.
- [ ] **Reiniciar la laptop una vez** (para que cerrar la tapa no la duerma) y comprobar que Comandas arrancó solo: abrir la dirección en un teléfono sin tocar la laptop.
- [ ] En Admin → Impresoras está la IP de cada impresora y "Imprimir prueba" saca papel en la correcta.
- [ ] `.env.production` tiene `RESPALDO_COPIA` con la carpeta de la memoria USB.
- [ ] Primer admin creado con PIN de 6 números; menú cargado; empleados dados de alta, cada uno con su PIN dicho en persona.
- [ ] `npm run revisar` sale sin ningún ✖. Los ⚠ se leen y se decide si importan.

## 2. Teléfonos y pantallas

- [ ] Cada teléfono de mesero tiene instalada la app Mesero (ícono naranja) y entra con su PIN.
- [ ] La pantalla de cocina tiene Cocina (rojo) y ya entró con el PIN de cocina (dura 30 días); caja tiene Caja (verde).
- [ ] Desde un teléfono **sin** entrar con PIN no se ven las comandas.
- [ ] Los teléfonos del personal están en la WiFi del personal. Si existe red de invitados, un teléfono conectado a ella **no** debe abrir Comandas.

## 3. Un servicio completo

- [ ] Caja abre el turno con el fondo de verdad.
- [ ] Un mesero pide en dos mesas, con notas y opciones. Sale el ticket en la impresora y aparece en cocina.
- [ ] Cocina marca listo; el mesero lo ve.
- [ ] Se agrega una segunda ronda a una mesa, se cancela un platillo y se da un descuento con el PIN de caja.
- [ ] Caja cobra una mesa en efectivo con propina y la otra con tarjeta.
- [ ] Caja hace el corte: el efectivo esperado coincide con lo que hay en el cajón, sale impreso y se descarga el PDF en el celular.

## 4. Cosas que van a pasar algún día

Hacerlas ahora, a propósito, para ver que se recupera solo.

- [ ] **Sin papel**: se quita el rollo y se pide algo. Las pantallas avisan "sin papel". Se pone el rollo: el ticket sale solo, una vez.
- [ ] **Impresora apagada**: se apaga, se piden dos cosas, se prende. Salen las dos, en orden.
- [ ] **Si hay impresora en caja**: la comanda sale en cocina y la cuenta en caja. Con la de caja apagada, cocina sigue imprimiendo y caja ve el aviso; al prenderla sale la cuenta.
- [ ] **Se va el internet**: se desconecta el cable de internet del router (no la luz). Todo sigue funcionando igual: Comandas no usa internet.
- [ ] **Se reinicia el router**: se apaga el router con un pedido a medio mandar. El teléfono dice "Todavía no sabemos si cocina la recibió" y lo reintenta solo al volver la WiFi; en cocina aparece **una** vez.
- [ ] **Se va la luz**: se desconecta el cargador de la laptop. Sigue funcionando con la batería y `npm run revisar` dice "Está usando la batería". Se vuelve a conectar.
- [ ] **Se cae la laptop**: se apaga a la fuerza (botón presionado) con una cuenta abierta y cobrada a medias. Al prenderla, Comandas arranca solo, la cuenta sigue con su cobro parcial y nadie tuvo que volver a poner su PIN.
- [ ] **Alguien se equivoca de PIN 5 veces**: la cuenta queda bloqueada, Admin muestra el aviso y se desbloquea desde Admin → Empleados.

## 5. Respaldos

- [ ] `npm run respaldo` hace uno y aparece también en la memoria USB.
- [ ] **Restaurar uno** (con el turno de prueba ya cerrado):
  ```bash
  sudo systemctl stop comandas
  npm run respaldo -- lista
  npm run respaldo -- restaurar <el-más-reciente>
  sudo systemctl start comandas
  ```
  Comandas vuelve a abrir con lo que tenía.

## 6. Antes de abrir de verdad

- [ ] Borrar lo de la prueba: la forma más limpia es empezar con la base vacía. Detener el servicio (`sudo systemctl stop comandas`), mover `data/comandas.db` y sus archivos `-wal` y `-shm` a otra carpeta (no borrarlos todavía), arrancar, volver a crear el admin, cargar el menú y los empleados. O dejarla, sabiendo que el turno de prueba aparece en los reportes.
- [ ] Cada empleado sabe su PIN y que al quinto error hay que pedirle a un admin que lo desbloquee.
- [ ] Alguien del local sabe qué hacer si algo falla (la tabla "Cuando algo falla" del README) y tiene a la mano un rollo de papel.
- [ ] El día de la apertura, antes de abrir: `npm run revisar`.
