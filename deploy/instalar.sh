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

echo "==> Instalando dependencias"
npm ci
echo "==> Compilando"
npm run build

if [ ! -f .env.production ]; then
  cp .env.example .env.production
  echo "==> Creé .env.production a partir de .env.example: revisa PRINTER_URL y lo demás."
fi
mkdir -p data

echo "==> Instalando servicios de systemd"
for u in comandas.service comandas-respaldo.service comandas-respaldo.timer; do
  sed -e "s|__DIR__|$DIR|g" -e "s|__USUARIO__|$USUARIO|g" -e "s|__NODE__|$NODE|g" "deploy/$u" | sudo tee "/etc/systemd/system/$u" >/dev/null
done
sudo systemctl daemon-reload
sudo systemctl enable comandas.service comandas-respaldo.timer
sudo systemctl restart comandas.service
sudo systemctl start comandas-respaldo.timer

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
    echo "Si aún no hay empleados:  npm run empleados -- agregar admin 1234 TuNombre"
    exit 0
  fi
  sleep 1
done
echo "No respondió en 30 s. Revisa el registro:  journalctl -u comandas -n 50" >&2
exit 1
