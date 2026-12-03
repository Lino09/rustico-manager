#!/usr/bin/env bash
# Instala una versión nueva: respalda, baja los cambios, compila y reinicia.
#   bash deploy/actualizar.sh
# Si algo sale mal, el servidor sigue con la versión anterior hasta el reinicio.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"
if [ "$(id -u)" -eq 0 ]; then echo "Córrelo como tu usuario normal, sin sudo." >&2; exit 1; fi

echo "Se va a compilar y reiniciar el servidor: por un par de minutos los teléfonos pueden ver"
echo "\"Sin conexión\" (lo que envíen se guarda y sale solo al volver). Mejor con el local cerrado."
read -r -p "¿Seguir? [s/N] " respuesta
case "$respuesta" in s | S | si | sí | SI | Sí) ;; *) echo "Cancelado."; exit 0 ;; esac

echo "==> Respaldo antes de actualizar"
# Con el servicio: usa la misma configuración (.env.production) que el timer.
sudo systemctl start comandas-respaldo.service
journalctl -u comandas-respaldo -n 3 --no-pager -o cat || true
echo "==> Bajando cambios"
git pull --ff-only
echo "==> Dependencias y compilación"
npm ci
npm run build
echo "==> Reiniciando (las cuentas y la cola de impresión se conservan)"
sudo systemctl restart comandas
PUERTO="$(grep -E '^PORT=' .env.production 2>/dev/null | tail -1 | cut -d= -f2 || true)"
PUERTO="${PUERTO:-3000}"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PUERTO/api/salud" >/dev/null 2>&1; then echo "Listo: versión $(git log -1 --format='%h %s')"; exit 0; fi
  sleep 1
done
echo "No respondió en 30 s. Revisa:  journalctl -u comandas -n 50" >&2
exit 1
