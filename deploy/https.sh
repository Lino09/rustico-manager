#!/usr/bin/env bash
# HTTPS en la red del local: Caddy delante de Comandas, con su propia autoridad de certificados.
# Con HTTPS las apps instaladas abren a pantalla completa (sin la barra de Chrome) y el PIN viaja
# cifrado por la WiFi.
#
#   bash deploy/https.sh                 agrega https://IP; http://IP:3000 sigue funcionando igual
#   bash deploy/https.sh 192.168.1.50    con esa IP (si la máquina tiene varias)
#   bash deploy/https.sh --solo-https    además cierra http://IP:3000 (sólo se entra cifrado)
#   bash deploy/https.sh quitar          vuelve a como estaba: http://IP:3000, sin Caddy
#
# Mejor con el local cerrado: cada aparato que quiera https instala el certificado una vez y
# vuelve a instalar sus apps desde https://IP. Los que no, siguen por http://IP:3000 como siempre.
# Córrelo como tu usuario normal; pide la contraseña de sudo para instalar y configurar Caddy.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"

# Las pruebas cambian estos para no tocar el sistema (pruebas/https.test.mjs).
SUDO="${COMANDAS_SUDO-sudo}"
CADDYFILE="${COMANDAS_CADDYFILE:-/etc/caddy/Caddyfile}"
CA_DIR="${COMANDAS_CADDY_CA:-/var/lib/caddy/.local/share/caddy/pki/authorities/local}"
REINICIAR_COMANDAS="${COMANDAS_REINICIAR:-sudo systemctl restart comandas}"
ARRANCAR_CADDY="${COMANDAS_ARRANCAR_CADDY:-sudo systemctl enable caddy --now --quiet && sudo systemctl restart caddy}"
APAGAR_CADDY="${COMANDAS_APAGAR_CADDY:-sudo systemctl disable --now caddy --quiet}"
HTTPS="${COMANDAS_HTTPS_PUERTO:-443}"
HTTP="${COMANDAS_HTTP_PUERTO:-80}"
ENV_FILE="$DIR/.env.production"
MARCA="# Lo pone deploy/https.sh --solo-https: sólo se entra por Caddy (https://IP)."

if [ "$(id -u)" -eq 0 ] && [ -z "${COMANDAS_PERMITIR_ROOT:-}" ]; then echo "Córrelo como tu usuario normal, sin sudo." >&2; exit 1; fi
[ -f "$ENV_FILE" ] || { echo "Falta .env.production: primero  bash deploy/instalar.sh" >&2; exit 1; }

PUERTO="$(grep -E '^PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2 || true)"
PUERTO="${PUERTO:-3000}"

# Con --solo-https: HOST=127.0.0.1 en .env.production, debajo de la marca (la última línea manda).
# Sólo se quita lo que puso este script; un HOST que alguien puso a mano se queda.
quitar_host() {
  local tmp
  tmp="$(mktemp)"
  awk -v marca="$MARCA" '$0 == marca { saltar = 1; next } saltar && /^HOST=/ { saltar = 0; next } { saltar = 0; print }' "$ENV_FILE" >"$tmp"
  cat "$tmp" >"$ENV_FILE"
  rm -f "$tmp"
}

esperar_salud() {
  for _ in $(seq 1 30); do
    curl -fsS --noproxy '*' "http://127.0.0.1:$PUERTO/api/salud" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

if [ "${1:-}" = "quitar" ]; then
  echo "==> Volviendo a http://IP:$PUERTO, sin Caddy"
  quitar_host
  eval "$REINICIAR_COMANDAS"
  eval "$APAGAR_CADDY" || true
  esperar_salud || { echo "Comandas no respondió en 30 s: journalctl -u comandas -n 50" >&2; exit 1; }
  echo "Listo. Se entra otra vez por:"
  for ip in $(hostname -I); do case "$ip" in *:*) ;; *) echo "   http://$ip:$PUERTO" ;; esac; done
  echo "Las apps instaladas desde https://IP dejan de servir: vuelve a instalarlas desde la dirección de arriba."
  exit 0
fi

# ---------- La IP ----------
IPS=()
for ip in $(hostname -I); do case "$ip" in *:*) ;; *) IPS+=("$ip") ;; esac; done
IP=""
SOLO_HTTPS=""
for arg in "$@"; do
  case "$arg" in
    --solo-https) SOLO_HTTPS=1 ;;
    -*) echo "No conozco la opción $arg (hay: --solo-https, quitar)." >&2; exit 1 ;;
    *) IP="$arg" ;;
  esac
done
if [ -z "$IP" ]; then
  if [ "${#IPS[@]}" -eq 1 ]; then
    IP="${IPS[0]}"
  else
    echo "Esta máquina tiene ${#IPS[@]} direcciones: ${IPS[*]:-ninguna}." >&2
    echo "Di cuál usan los teléfonos (la de la WiFi del local):  bash deploy/https.sh 192.168.1.50" >&2
    exit 1
  fi
fi
if ! [[ "$IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then echo "\"$IP\" no es una IP (algo como 192.168.1.50)." >&2; exit 1; fi
if [ -z "${COMANDAS_IP_LIBRE:-}" ] && ! printf '%s\n' "${IPS[@]}" | grep -qxF "$IP"; then
  echo "$IP no es de esta máquina (tiene: ${IPS[*]:-ninguna})." >&2
  exit 1
fi

echo "Se va a poner HTTPS en https://$IP"
echo "  - El certificado vale sólo para esa IP: tiene que ser fija (resérvala en el router; ver README)."
if [ -n "$SOLO_HTTPS" ]; then
  echo "  - Desde ahora sólo se entra por https://$IP; http://$IP:$PUERTO deja de funcionar."
else
  echo "  - http://$IP:$PUERTO sigue funcionando igual, para los aparatos que no instalen el certificado."
fi
if [ -z "${COMANDAS_SIN_PREGUNTAR:-}" ]; then
  read -r -p "¿Seguir? [s/N] " respuesta
  case "$respuesta" in s | S | si | sí | SI | Sí) ;; *) echo "Cancelado."; exit 0 ;; esac
fi

# ---------- Caddy ----------
if ! command -v caddy >/dev/null; then
  echo "==> Instalando Caddy"
  $SUDO apt-get update -qq
  if ! $SUDO apt-get install -y caddy; then
    # Ubuntu 22.04 y anteriores no lo traen: el repositorio oficial de Caddy (caddyserver.com/docs/install).
    echo "==> Agregando el repositorio oficial de Caddy"
    $SUDO apt-get install -y curl gnupg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | $SUDO gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | $SUDO tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
    $SUDO apt-get update
    $SUDO apt-get install -y caddy
  fi
fi

# Otro programa en el 80 o el 443 (Apache, nginx…) no dejaría arrancar a Caddy.
OCUPADO="$(ss -ltnpH 2>/dev/null | awk -v a=":$HTTPS" -v b=":$HTTP" '($4 ~ a"$" || $4 ~ b"$") && $0 !~ /caddy/' || true)"
if [ -n "$OCUPADO" ]; then
  echo "Otro programa ya usa el puerto $HTTP o $HTTPS:" >&2
  echo "$OCUPADO" >&2
  echo "Apágalo (p. ej. sudo systemctl disable --now apache2) y vuelve a correr esto." >&2
  exit 1
fi

echo "==> Configurando Caddy para https://$IP"
NUEVO="$(mktemp)"
sed -e "s|__IP__|$IP|g" -e "s|__PUERTO__|$PUERTO|g" -e "s|__HTTPS__|$HTTPS|g" -e "s|__HTTP__|$HTTP|g" -e "s|__CA__|$CA_DIR|g" \
  deploy/Caddyfile >"$NUEVO"
caddy validate --config "$NUEVO" --adapter caddyfile >/dev/null 2>&1 || {
  caddy validate --config "$NUEVO" --adapter caddyfile >&2 || true
  echo "La configuración de Caddy no es válida (arriba el detalle)." >&2
  rm -f "$NUEVO"
  exit 1
}
if $SUDO test -f "$CADDYFILE" && ! $SUDO grep -q "deploy/https.sh" "$CADDYFILE"; then
  $SUDO cp "$CADDYFILE" "$CADDYFILE.antes-de-comandas"
  echo "    El Caddyfile que había quedó en $CADDYFILE.antes-de-comandas"
fi
$SUDO mkdir -p "$(dirname "$CADDYFILE")"
$SUDO install -m 0644 "$NUEVO" "$CADDYFILE"
rm -f "$NUEVO"

ANTES="$(cat "$ENV_FILE")"
quitar_host
if [ -n "$SOLO_HTTPS" ]; then
  echo "==> Comandas sólo por Caddy (HOST=127.0.0.1)"
  printf '%s\nHOST=127.0.0.1\n' "$MARCA" >>"$ENV_FILE"
fi
# Sólo se reinicia si cambió de dónde escucha (unos segundos de "Sin conexión").
if [ "$ANTES" != "$(cat "$ENV_FILE")" ]; then eval "$REINICIAR_COMANDAS"; fi
eval "$ARRANCAR_CADDY"
esperar_salud || { echo "Comandas no respondió en 30 s: journalctl -u comandas -n 50" >&2; exit 1; }

# ---------- Comprobar como lo haría un teléfono ----------
echo "==> Comprobando"
CERT="$(mktemp)"
trap 'rm -f "$CERT"' EXIT
listo=""
for _ in $(seq 1 30); do
  if curl -fsS --noproxy '*' "http://$IP:$HTTP/certificado" -o "$CERT" 2>/dev/null && grep -q "BEGIN CERTIFICATE" "$CERT" &&
    curl -fsS --noproxy '*' --cacert "$CERT" "https://$IP:$HTTPS/api/salud" >/dev/null 2>&1; then
    listo=1
    break
  fi
  sleep 1
done
if [ -z "$listo" ]; then
  echo "No se pudo entrar por https://$IP con el certificado de Caddy." >&2
  echo "Revisa:  journalctl -u caddy -n 50   (y para volver como estaba:  bash deploy/https.sh quitar)" >&2
  exit 1
fi
SIGUE_HTTP=""
if curl -fsS --noproxy '*' -m 3 "http://$IP:$PUERTO/api/salud" >/dev/null 2>&1; then SIGUE_HTTP=1; fi
if [ -n "$SOLO_HTTPS" ] && [ -n "$SIGUE_HTTP" ]; then
  echo "    Ojo: http://$IP:$PUERTO todavía responde; revisa HOST en .env.production." >&2
elif [ -z "$SOLO_HTTPS" ] && [ -z "$SIGUE_HTTP" ]; then
  echo "    Ojo: http://$IP:$PUERTO no responde; revisa HOST en .env.production (debe ser 0.0.0.0 o no estar)." >&2
fi
CADUCA="$(openssl x509 -enddate -noout -in "$CERT" 2>/dev/null | cut -d= -f2 || true)"

cat <<FIN

Listo: https://$IP funciona${CADUCA:+ (el certificado de la autoridad vale hasta $CADUCA)}.
$(if [ -z "$SOLO_HTTPS" ] && [ -n "$SIGUE_HTTP" ]; then echo "http://$IP:$PUERTO sigue funcionando igual: los aparatos que no hagas hoy siguen como siempre."; fi)

En cada teléfono o tablet que quieras a pantalla completa, una vez:
  1. Abre  http://$IP/certificado  (con http, sin la s) y se baja rustico-certificado.crt
  2. Instálalo como AUTORIDAD:
     Android: Ajustes → Seguridad → Más ajustes → Cifrado y credenciales → Instalar un certificado
              → "Certificado de CA" (NO "VPN y apps" ni "Wi-Fi") → elige el archivo de Descargas.
     iPhone:  Ajustes → Perfil descargado → Instalar; luego Ajustes → General → Información
              → Ajustes de confianza de certificados → actívalo.
  3. Cierra Chrome por completo (Ajustes → Apps → Chrome → Forzar detención), para que lo tome.
  4. Borra en ese aparato las apps que estaban instaladas desde http://…:$PUERTO (son de la
     dirección vieja y siguen abriendo con barra)
  5. Abre  https://$IP/caja  (o /mesero, /cocina, o https://$IP para la principal):
     debe verse el candado, sin "No seguro". Luego ⋮ → "Instalar app".
     Si sólo ofrece "Agregar a pantalla de inicio" o ves "No seguro", repite 2 y 3.

Para revisar que siga bien:  npm run revisar
FIN
