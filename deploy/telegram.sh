#!/usr/bin/env bash
# Bot de Telegram para saber desde donde sea cómo está la laptop, y que avise si algo se cae.
#   bash deploy/telegram.sh           conecta el bot (o lo cambia por otro) y lo prende
#   bash deploy/telegram.sh quitar    lo apaga y borra su clave de esta máquina
#
# No abre nada a internet: la laptop es la que pregunta si hay mensajes. Sólo informa.
# Córrelo como tu usuario normal; pide la contraseña de sudo para instalar el servicio.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"

if [ "$(id -u)" -eq 0 ]; then echo "Córrelo como tu usuario normal, sin sudo." >&2; exit 1; fi
[ -f .env.production ] || { echo "Falta .env.production: primero  bash deploy/instalar.sh" >&2; exit 1; }
NODE="$(command -v node)" || { echo "Falta Node.js." >&2; exit 1; }
UNIDAD=/etc/systemd/system/comandas-vigia.service

if [ "${1:-}" = "quitar" ]; then
  sudo systemctl disable --now comandas-vigia.service 2>/dev/null || true
  sudo rm -f "$UNIDAD"
  sudo systemctl daemon-reload
  "$NODE" scripts/vigia.mjs olvidar
  echo "Listo: el bot ya no contesta. Para borrarlo también de Telegram: /deletebot en @BotFather."
  exit 0
fi

echo "Primero crea el bot, en Telegram:"
echo "  1. Busca  @BotFather  (el de la palomita azul) y mándale  /newbot"
echo "  2. Ponle un nombre, y un usuario que termine en  bot"
echo "  3. Te da una clave como  123456789:AAE…  Es como una contraseña: no la compartas."
echo
read -rsp "Pega aquí la clave y da Enter (no se ve al pegarla): " TOKEN_NUEVO
echo
# Dos a la vez se pelean por los mensajes: si ya había uno andando, se apaga primero.
if [ -f "$UNIDAD" ]; then sudo systemctl stop comandas-vigia.service || true; fi
if ! TOKEN_NUEVO="$TOKEN_NUEVO" "$NODE" scripts/vigia.mjs vincular; then
  if [ -f "$UNIDAD" ]; then sudo systemctl start comandas-vigia.service || true; fi
  exit 1
fi

echo "==> Prendiendo el servicio (también arranca solo al prender la laptop)"
sed -e "s|__DIR__|$DIR|g" -e "s|__USUARIO__|$(id -un)|g" -e "s|__NODE__|$NODE|g" deploy/comandas-vigia.service |
  sudo tee "$UNIDAD" >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --quiet comandas-vigia.service
sudo systemctl restart comandas-vigia.service
sleep 3
if [ "$(systemctl is-active comandas-vigia)" != active ]; then
  echo "No arrancó. Revisa:  journalctl -u comandas-vigia -n 20" >&2
  exit 1
fi
echo "Listo. Escríbele  estado  al bot desde tu teléfono."
