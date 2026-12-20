# Funciones para instalar y cambiar de versión sin tocar la que está corriendo.
# Las usan deploy/instalar.sh y deploy/actualizar.sh (con `source`); no se corre sola.
#
#   <proyecto>/
#     data/                  la base y los respaldos: ninguna versión los toca
#     .env.production        la configuración, una para todas las versiones
#     versiones/<commit>/    cada versión con su node_modules y su compilación
#     actual -> versiones/…  de aquí corre el servicio
#
# Se compila la versión nueva en su carpeta mientras la otra sigue atendiendo; luego se cambia
# `actual` de un jalón y se reinicia (unos segundos). Si no responde, se regresa a la anterior.
#
# Para probarlo sin systemd, todo lo que toca la máquina se puede cambiar por variables:
#   COMANDAS_NPM          npm a usar (por defecto: npm)
#   COMANDAS_REINICIAR    cómo reiniciar el servicio (por defecto: sudo systemctl restart comandas)
#   COMANDAS_ESPERA       segundos que se espera a que responda (por defecto: 30)

NPM="${COMANDAS_NPM:-npm}"
REINICIAR="${COMANDAS_REINICIAR:-sudo systemctl restart comandas}"
ESPERA="${COMANDAS_ESPERA:-30}"
VERSIONES="$DIR/versiones"
GUARDAR=3 # versiones que se quedan en disco (la actual, la anterior y una más)

# El valor de una variable en .env.production (vacío si no está).
leer_env() {
  grep -E "^$1=" "$DIR/.env.production" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d "\"'" || true
}

puerto() {
  local p
  p="$(leer_env PORT)"
  echo "${p:-3000}"
}

version_actual() {
  [ -L "$DIR/actual" ] && basename "$(readlink "$DIR/actual")" || true
}

# Deja lista versiones/<commit>: el código de ese commit, sus dependencias y compilado.
# Si ya estaba lista, no hace nada. Si falla, no toca la versión que está corriendo.
preparar_version() {
  local commit="$1" destino="$VERSIONES/$1"
  if [ -f "$destino/.lista" ]; then
    echo "    La versión $commit ya estaba compilada."
    return 0
  fi
  rm -rf "$destino" # una compilación anterior que se quedó a medias
  mkdir -p "$destino"
  git -C "$DIR" archive "$commit" | tar -x -C "$destino"
  # Se compila en su carpeta final: la compilación guarda rutas y no conviene moverla después.
  if (cd "$destino" && "$NPM" ci --no-audit --no-fund && "$NPM" run build); then
    date -Iseconds >"$destino/.lista"
  else
    echo "La versión $commit no compiló. La que está corriendo sigue igual." >&2
    rm -rf "$destino"
    return 1
  fi
}

# ¿Responde el servidor? Espera hasta $ESPERA segundos.
esperar_salud() {
  local url="http://127.0.0.1:$(puerto)/api/salud"
  for _ in $(seq 1 "$ESPERA"); do
    if curl -fsS -m 2 "$url" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  return 1
}

# Apunta `actual` a la versión (de un jalón: nunca queda a medias) y reinicia.
apuntar_a() {
  ln -sfn "versiones/$1" "$DIR/actual.nuevo"
  mv -Tf "$DIR/actual.nuevo" "$DIR/actual"
  # 9>&-: el servidor no debe heredar el candado de actualizar.sh (se quedaría con él).
  $REINICIAR 9>&-
}

# Cambia a la versión <commit> (ya preparada). Si no responde, regresa a la que estaba.
cambiar_a() {
  local nueva="$1" anterior
  anterior="$(version_actual)"
  apuntar_a "$nueva"
  if esperar_salud; then
    [ -n "$anterior" ] && [ "$anterior" != "$nueva" ] && echo "$anterior" >"$VERSIONES/.anterior"
    return 0
  fi
  if [ -n "$anterior" ] && [ "$anterior" != "$nueva" ]; then
    echo "La versión $nueva no respondió en $ESPERA s: regreso a $anterior." >&2
    apuntar_a "$anterior"
    if esperar_salud; then
      echo "De vuelta en $anterior; todo sigue como antes." >&2
    else
      echo "¡Tampoco responde $anterior! Revisa:  journalctl -u comandas -n 50" >&2
    fi
  else
    echo "La versión $nueva no respondió en $ESPERA s. Revisa:  journalctl -u comandas -n 50" >&2
  fi
  return 1
}

# Borra versiones viejas: se quedan la actual, la anterior y las más recientes hasta $GUARDAR.
limpiar_versiones() {
  local actual anterior
  actual="$(version_actual)"
  anterior="$(cat "$VERSIONES/.anterior" 2>/dev/null || true)"
  local n=0
  for v in $(ls -1t "$VERSIONES" 2>/dev/null); do
    [ -d "$VERSIONES/$v" ] || continue
    if [ "$v" = "$actual" ] || [ "$v" = "$anterior" ]; then continue; fi
    n=$((n + 1))
    if [ "$n" -gt $((GUARDAR - 2)) ]; then rm -rf "${VERSIONES:?}/$v"; fi
  done
}
