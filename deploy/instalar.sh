#!/usr/bin/env bash
# Instala Comandas como servicio en Linux con systemd (Ubuntu, Debian, Mint…).
# Córrelo como tu usuario normal desde la carpeta del proyecto:  bash deploy/instalar.sh
# Pide la contraseña de sudo sólo para instalar los servicios.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"

if [ "$(id -u)" -eq 0 ]; then
  echo "No lo corras con sudo ni como root: córrelo como el usuario que va a ser dueño de la base." >&2
  exit 1
fi
case "$DIR" in *" "*) echo "La carpeta del proyecto no debe tener espacios: $DIR" >&2; exit 1 ;; esac

NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then echo "Falta Node.js 20 o más nuevo (https://nodejs.org)." >&2; exit 1; fi
MAYOR="$("$NODE" -p 'process.versions.node.split(".")[0]')"
if [ "$MAYOR" -lt 20 ]; then echo "Node.js $MAYOR es muy viejo; hace falta 20 o más nuevo." >&2; exit 1; fi
USUARIO="$(id -un)"
# shellcheck source=versiones.sh
source "$DIR/deploy/versiones.sh"

echo "==> Instalando dependencias de los comandos (npm run empleados, respaldo, revisar…)"
npm ci --no-audit --no-fund
VERSION="$(git rev-parse --short HEAD)"
echo "==> Compilando la versión $VERSION en versiones/$VERSION"
preparar_version "$VERSION"

if [ ! -f .env.production ]; then
  cp .env.example .env.production
  echo "==> Creé .env.production a partir de .env.example: revisa PRINTER_URL y lo demás."
fi
mkdir -p data
# El servicio corre de `actual`; las actualizaciones compilan aparte y sólo cambian este enlace.
ln -sfn "versiones/$VERSION" "$DIR/actual.nuevo"
mv -Tf "$DIR/actual.nuevo" "$DIR/actual"

echo "==> Instalando servicios de systemd"
UNIDADES="comandas.service comandas-respaldo.service comandas-respaldo.timer comandas-actualizar.service comandas-actualizar.timer"
# El bot de Telegram sólo si ya se conectó (deploy/telegram.sh): se pone al día por si cambió Node o la carpeta.
if [ -f /etc/systemd/system/comandas-vigia.service ]; then UNIDADES="$UNIDADES comandas-vigia.service"; fi
for u in $UNIDADES; do
  sed -e "s|__DIR__|$DIR|g" -e "s|__USUARIO__|$USUARIO|g" -e "s|__NODEBIN__|$(dirname "$NODE")|g" -e "s|__NODE__|$NODE|g" "deploy/$u" |
    sudo tee "/etc/systemd/system/$u" >/dev/null
done
sudo systemctl daemon-reload

echo "==> Permiso para que las actualizaciones solas reinicien el servicio (sólo eso)"
# Sin contraseña, pero sólo estos dos comandos exactos: reiniciar Comandas y respaldar.
SYSTEMCTL="$(command -v systemctl)"
REGLA="$(mktemp)"
printf '# Lo pone Comandas (deploy/instalar.sh) para deploy/actualizar.sh auto.\n%s ALL=(root) NOPASSWD: %s restart comandas, %s start comandas-respaldo.service\n' \
  "$USUARIO" "$SYSTEMCTL" "$SYSTEMCTL" >"$REGLA"
if sudo visudo -cqf "$REGLA"; then
  sudo install -m 0440 -o root -g root "$REGLA" /etc/sudoers.d/comandas
else
  echo "    No se pudo poner el permiso: las actualizaciones solas no podrán reiniciar." >&2
fi
rm -f "$REGLA"

echo "==> Que la máquina no se duerma: es el servidor del restaurante"
# Sin esto, Ubuntu suspende la laptop al cerrar la tapa o tras un rato sin usarla, y el
# sistema se cae en pleno servicio. Bloquear los modos de suspensión vale desde ya; lo de la
# tapa, desde el siguiente arranque (reiniciar systemd-logind cerraría la sesión gráfica).
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target >/dev/null 2>&1
sudo mkdir -p /etc/systemd/logind.conf.d
printf '%s\n' '# Lo pone Comandas (deploy/instalar.sh): la máquina es el servidor del restaurante.' \
  '[Login]' 'HandleLidSwitch=ignore' 'HandleLidSwitchExternalPower=ignore' 'HandleLidSwitchDocked=ignore' \
  'HandleSuspendKey=ignore' 'HandleHibernateKey=ignore' 'IdleAction=ignore' |
  sudo tee /etc/systemd/logind.conf.d/comandas.conf >/dev/null

sudo systemctl enable comandas.service comandas-respaldo.timer comandas-actualizar.timer
sudo systemctl restart comandas.service
sudo systemctl start comandas-respaldo.timer comandas-actualizar.timer
sudo systemctl try-restart comandas-vigia.service 2>/dev/null || true

PUERTO="$(grep -E '^PORT=' .env.production | tail -1 | cut -d= -f2 || true)"
PUERTO="${PUERTO:-3000}"
echo "==> Esperando a que arranque"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PUERTO/api/salud" >/dev/null 2>&1; then
    echo
    echo "Listo. Comandas está corriendo y arrancará solo al prender la máquina."
    echo "Desde los teléfonos (misma red WiFi):"
    for ip in $(hostname -I); do case "$ip" in *:*) ;; *) echo "   http://$ip:$PUERTO" ;; esac; done
    echo
    echo "Si aún no hay empleados:  npm run empleados -- agregar admin 123456 TuNombre"
    echo "Para revisar que todo esté bien (impresora, respaldos, suspensión…):  npm run revisar"
    echo "Las versiones nuevas se instalan solas cuando el local está quieto (ver: journalctl -u comandas-actualizar)."
    exit 0
  fi
  sleep 1
done
echo "No respondió en 30 s. Revisa el registro:  journalctl -u comandas -n 50" >&2
exit 1
