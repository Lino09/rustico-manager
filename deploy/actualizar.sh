#!/usr/bin/env bash
# Instala una versión nueva sin arriesgar la que está corriendo.
#   bash deploy/actualizar.sh             baja la versión nueva, la compila aparte y cambia a ella
#   bash deploy/actualizar.sh regresar    vuelve a la versión anterior
#   bash deploy/actualizar.sh auto        lo que corre solo cada 15 min (comandas-actualizar.timer):
#                                         si hay versión nueva la compila, y sólo cambia a ella
#                                         cuando el local está quieto (scripts/quieto.mjs)
#
# Mientras se compila, el servicio sigue normal. El cambio tarda unos segundos (los teléfonos
# ven "Sin conexión" y reenvían solos). Si la nueva no responde, regresa sola a la anterior.
# La base (data/) no se toca; los cambios a la base sólo agregan cosas, así que una versión
# anterior sigue funcionando con ella. Antes de cambiar se hace un respaldo, por si acaso.
#
# Qué versión se baja: la de la rama que sigue el proyecto (main), o la de ACTUALIZAR_RAMA en
# .env.production. Así un restaurante puede ir en "estable" mientras otro prueba primero lo nuevo.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"
# shellcheck source=versiones.sh
source "$DIR/deploy/versiones.sh"
RESPALDAR="${COMANDAS_RESPALDAR:-sudo systemctl start comandas-respaldo.service}"

if [ "$(id -u)" -eq 0 ]; then echo "Córrelo como tu usuario normal, sin sudo." >&2; exit 1; fi
if [ ! -L "$DIR/actual" ]; then
  echo "Esta instalación no usa carpetas de versiones todavía. Corre primero:  bash deploy/instalar.sh" >&2
  exit 1
fi

# Una sola a la vez: el timer y alguien a mano no deben compilar ni cambiar al mismo tiempo.
mkdir -p "$VERSIONES"
exec 9>"$VERSIONES/.candado"
if ! flock -n 9; then echo "Ya hay una actualización corriendo; espera a que termine." >&2; exit 1; fi

AUTO=""
if [ "${1:-}" = "auto" ]; then AUTO=1; COMANDAS_SIN_PREGUNTAR=1; fi
FALLIDA="$VERSIONES/.fallida"

if [ "${1:-}" = "regresar" ]; then
  anterior="$(cat "$VERSIONES/.anterior" 2>/dev/null || true)"
  if [ -z "$anterior" ] || [ ! -f "$VERSIONES/$anterior/.lista" ]; then
    echo "No hay una versión anterior guardada a la cual regresar." >&2
    exit 1
  fi
  echo "==> Regresando de $(version_actual) a $anterior"
  cambiar_a "$anterior"
  echo "Listo: corriendo $anterior."
  exit 0
fi

if [ -z "${COMANDAS_SIN_PREGUNTAR:-}" ]; then
  echo "Se va a bajar y compilar la versión nueva (el servicio sigue normal mientras tanto)."
  echo "Al final se reinicia: unos segundos de \"Sin conexión\" en los teléfonos."
  read -r -p "¿Seguir? [s/N] " respuesta
  case "$respuesta" in s | S | si | sí | SI | Sí) ;; *) echo "Cancelado."; exit 0 ;; esac
fi

echo "==> Bajando cambios"
if ! git fetch --quiet; then
  [ -n "$AUTO" ] && { echo "Sin internet o sin acceso al repositorio; se vuelve a intentar al rato."; exit 0; }
  echo "No se pudieron bajar los cambios (¿hay internet?)." >&2
  exit 1
fi
rama="$(leer_env ACTUALIZAR_RAMA)"
if [ -n "$rama" ]; then
  nueva="$(git rev-parse --short "origin/$rama")"
else
  nueva="$(git rev-parse --short @{u})"
  rama="$(git rev-parse --abbrev-ref @{u})"
  rama="${rama#*/}"
  if [ "$rama" != main ]; then
    echo "OJO: esta máquina sigue la rama \"$rama\", no main: no recibe las versiones nuevas." >&2
    echo "     Para volver:  git switch main   y otra vez este comando." >&2
  fi
fi
actual="$(version_actual)"
if [ "$nueva" = "$actual" ]; then
  echo "Ya está corriendo la versión más nueva ($actual)."
  rm -f "$FALLIDA"
  exit 0
fi
# Sola no se reintenta una versión que ya falló (cada 15 min compilaría de nuevo); a mano, sí.
if [ -n "$AUTO" ] && [ "$(cat "$FALLIDA" 2>/dev/null)" = "$nueva" ]; then
  echo "La versión $nueva ya falló antes; se espera a la siguiente. Sigue $actual."
  exit 0
fi
echo "    De $actual a $nueva: $(git log -1 --format=%s "$nueva")"

echo "==> Compilando $nueva aparte (el servicio sigue atendiendo)"
if ! preparar_version "$nueva"; then
  echo "$nueva" >"$FALLIDA"
  exit 1
fi

if [ -n "$AUTO" ]; then
  # De la versión nueva: así decide con su propio criterio. Para las pruebas, COMANDAS_QUIETO.
  QUIETO="${COMANDAS_QUIETO:-node $VERSIONES/$nueva/scripts/quieto.mjs}"
  if ! motivo="$($QUIETO 2>&1)"; then
    echo "==> $nueva está lista; se cambia cuando el local esté quieto (ahora: ${motivo:-no se pudo saber})."
    exit 0
  fi
fi

echo "==> Respaldo antes de cambiar"
$RESPALDAR || echo "    (no se pudo respaldar; revisa journalctl -u comandas-respaldo)" >&2

echo "==> Cambiando a $nueva"
if ! cambiar_a "$nueva"; then
  echo "$nueva" >"$FALLIDA"
  exit 1
fi
rm -f "$FALLIDA"

echo "==> Poniendo al día los comandos (npm run empleados, respaldo, revisar…)"
# El servicio ya corre de versiones/; esto sólo afecta a los comandos de la carpeta del proyecto.
if git merge --ff-only --quiet "$nueva" && "$NPM" ci --no-audit --no-fund >/dev/null; then
  echo "    Listos."
else
  echo "    No se pudieron poner al día (el servicio está bien). Revisa con:  git status" >&2
fi
limpiar_versiones
echo "Listo: corriendo $nueva ($(git log -1 --format=%s "$nueva")). Para volver atrás:  bash deploy/actualizar.sh regresar"
