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
- Descuento = porcentaje o monto a la cuenta, o cortesía de un platillo.

## El admin no se ve desde fuera del local

Se descartó entrar al admin desde casa: el sistema se queda dentro del local, sin exponerlo a internet. En su lugar, al cerrar el turno se descarga el **reporte del cierre en PDF** en el celular de quien hizo el corte, y desde Admin → Reportes cualquier admin lo baja estando en el local.

- No proponer VPN, túneles ni acceso remoto mientras siga en pie esta decisión.
- Mandarlo por correo quedó como idea para después: necesitaría encolarse y reintentar como la impresión, porque el local puede no tener internet.

## Pendiente: ¿en el local o en la nube?

Se les presentaron las dos opciones (diciembre de 2026). Depende de qué tan seguido se va el internet en el local:

- **En el local** (lo que hay hoy): una laptop con Ubuntu en la red del restaurante. Sin mensualidad y sin depender de internet. Falta un no-break y una memoria USB fija para los respaldos (`RESPALDO_COPIA`).
- **En la nube**: un servidor de 2 GB en la Ciudad de México, con dominio y HTTPS real, y un internet de respaldo 4G (unos $450–600 al mes). La impresora necesitaría un puente en el local (túnel WireGuard desde la laptop) o una impresora con nube (Epson TM-m30III con Server Direct Print, Star TSP143IV con CloudPRNT). Antes de abrirlo a internet: límite de intentos de PIN por conexión y aparatos autorizados. Esto revertiría la decisión de arriba.

La impresora todavía no se compra: la recomendada para el local es la 3nStar RPT008 Ethernet (alternativa: Epson TM-T20III Ethernet). Si van por la nube, conviene una de las que imprimen desde internet.
