#!/usr/bin/env bash
# Instala una versión nueva sin arriesgar la que está corriendo.
#   bash deploy/actualizar.sh             baja la versión nueva, la compila aparte y cambia a ella
#   bash deploy/actualizar.sh regresar    vuelve a la versión anterior
#
# Mientras se compila, el servicio sigue normal. El cambio tarda unos segundos (los teléfonos
# ven "Sin conexión" y reenvían solos). Si la nueva no responde, regresa sola a la anterior.
# La base (data/) no se toca; los cambios a la base sólo agregan cosas, así que una versión
# anterior sigue funcionando con ella. Antes de cambiar se hace un respaldo, por si acaso.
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
git fetch --quiet
nueva="$(git rev-parse --short @{u})"
actual="$(version_actual)"
if [ "$nueva" = "$actual" ]; then
  echo "Ya está corriendo la versión más nueva ($actual)."
  exit 0
fi
echo "    De $actual a $nueva: $(git log -1 --format=%s "$nueva")"

echo "==> Compilando $nueva aparte (el servicio sigue atendiendo)"
preparar_version "$nueva"

echo "==> Respaldo antes de cambiar"
$RESPALDAR || echo "    (no se pudo respaldar; revisa journalctl -u comandas-respaldo)" >&2

echo "==> Cambiando a $nueva"
cambiar_a "$nueva"

echo "==> Poniendo al día los comandos (npm run empleados, respaldo, revisar…)"
# El servicio ya corre de versiones/; esto sólo afecta a los comandos de la carpeta del proyecto.
if git merge --ff-only --quiet "$nueva" && "$NPM" ci --no-audit --no-fund >/dev/null; then
  echo "    Listos."
else
  echo "    No se pudieron poner al día (el servicio está bien). Revisa con:  git status" >&2
fi
limpiar_versiones
echo "Listo: corriendo $nueva ($(git log -1 --format=%s "$nueva")). Para volver atrás:  bash deploy/actualizar.sh regresar"
