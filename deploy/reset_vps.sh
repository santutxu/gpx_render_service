#!/usr/bin/env bash
# ==============================================================================
# CUMBRE — RESET TOTAL + RE-DESPLIEGUE LIMPIO
# VPS PiensaSolution 826 MiB / 1 CPU / 3.1 GB
#
# Borra TODO lo instalado por deploy.sh y lo vuelve a desplegar desde cero
# con TODOS los fixes (rsync --delete no borra data, .env sin inline #,
#   config.py robusto a comentarios)
#
# Uso:
#   # 1. Sube el proyecto con los fixes a la VPS
#   scp -r gpx_render_service root@IP:/tmp/
#
#   # 2. Ejecuta (como root)
#   chmod +x /tmp/gpx_render_service/deploy/reset_vps.sh
#   sudo /tmp/gpx_render_service/deploy/reset_vps.sh
#
#   # Con dominio+SSL:
#   sudo /tmp/gpx_render_service/deploy/reset_vps.sh --domain cumbre.tu.dominio --email admin@tu.dominio
#
#   # Solo borrar sin re-desplegar:
#   sudo /tmp/gpx_render_service/deploy/reset_vps.sh --purge-only
#
#   # Sin confirmación (para CI):
#   sudo /tmp/gpx_render_service/deploy/reset_vps.sh --yes
# ==============================================================================

set -euo pipefail

REPO_SRC="/tmp/gpx_render_service"
INSTALL_DIR="/opt/gpx_render"
DATA_DIR="$INSTALL_DIR/data"
DOMAIN=""
EMAIL=""
PURGE_ONLY=0
YES=0
KEEP_SWAP=0
KEEP_NGINX_CONF=0

# Colores
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
log()  { echo -e "${GREEN}[reset]${NC} $*"; }
warn() { echo -e "${YELLOW}[warn]${NC} $*"; }
err()  { echo -e "${RED}[error]${NC} $*" >&2; }
step() { echo -e "\n${CYAN}━━━ $* ━━━${NC}\n"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2;;
    --email)  EMAIL="$2"; shift 2;;
    --purge-only) PURGE_ONLY=1; shift;;
    --yes|-y) YES=1; shift;;
    --keep-swap) KEEP_SWAP=1; shift;;
    --keep-nginx) KEEP_NGINX_CONF=1; shift;;
    --src) REPO_SRC="$2"; shift 2;;
    --help|-h) echo "Uso: $0 [--domain DOMINIO] [--email EMAIL] [--purge-only] [--yes] [--keep-swap]"; exit 0;;
    *) err "Opción desconocida: $1"; exit 1;;
  esac
done

if [[ $EUID -ne 0 ]]; then err "Ejecuta como root: sudo $0"; exit 1; fi

# ── 0. Resumen y confirmación ───────────────────────────────────────────
step "RESET TOTAL — Se borrará todo lo desplegado"

echo "  INSTALL_DIR: $INSTALL_DIR"
echo "  REPO_SRC:    $REPO_SRC (se conserva como origen)"
echo "  NGINX:       /etc/nginx/sites-{available,enabled}/cumbre"
echo "  SYSTEMD:     /etc/systemd/system/gpxrender.service"
echo "  USER:        gpxrender"
echo "  DATA:        $DATA_DIR (vídeos + tile_cache + gpx_render.db)"
echo "  PURGE_ONLY:  $PURGE_ONLY"
if [[ -n "$DOMAIN" ]]; then echo "  DOMAIN:      $DOMAIN (re-desplegará con SSL)"; fi
echo ""
warn "¡Esto borra TODOS los vídeos, cachés y la DB de /opt/gpx_render!"
echo ""

if [[ $YES -eq 0 ]]; then
  read -p "¿Continuar? escribe 'BORRAR' para confirmar: " CONFIRM
  if [[ "$CONFIRM" != "BORRAR" ]]; then echo "Cancelado."; exit 0; fi
fi

# ── 1. Parar y quitar systemd ───────────────────────────────────────────
step "1/6 — Parando y eliminando servicio systemd"

if systemctl is-active --quiet gpxrender 2>/dev/null; then
  log "Parando gpxrender..."
  systemctl stop gpxrender || true
fi
if systemctl is-enabled --quiet gpxrender 2>/dev/null; then
  log "Deshabilitando gpxrender..."
  systemctl disable gpxrender || true
fi
if [[ -f /etc/systemd/system/gpxrender.service ]]; then
  log "Borrando /etc/systemd/system/gpxrender.service"
  rm -f /etc/systemd/system/gpxrender.service
  systemctl daemon-reload
  systemctl reset-failed gpxrender 2>/dev/null || true
fi
# Matar procesos huérfanos de uvicorn por si quedaron colgados (1 CPU, poca RAM)
pkill -f "uvicorn.*gpx_render" 2>/dev/null || true
pkill -f "gpxrender" 2>/dev/null || true
sleep 1

# ── 2. Nginx ─────────────────────────────────────────────────────────────
step "2/6 — Eliminando configuración Nginx"

if [[ $KEEP_NGINX_CONF -eq 0 ]]; then
  if [[ -f /etc/nginx/sites-enabled/cumbre ]]; then
    log "Quitando sites-enabled/cumbre"
    rm -f /etc/nginx/sites-enabled/cumbre
  fi
  if [[ -f /etc/nginx/sites-available/cumbre ]]; then
    log "Quitando sites-available/cumbre"
    rm -f /etc/nginx/sites-available/cumbre
  fi
  # Quitar cache de tiles si lo creamos nosotros
  if grep -q "proxy_cache_path.*tiles" /etc/nginx/nginx.conf 2>/dev/null; then
    warn "Eliminando proxy_cache_path tiles de nginx.conf"
    sed -i '/proxy_cache_path.*tiles/d' /etc/nginx/nginx.conf
    rm -rf /var/cache/nginx/tiles 2>/dev/null || true
  fi
  # Restaurar default si no hay ningún site
  if [[ ! -f /etc/nginx/sites-enabled/default ]] && [[ -f /etc/nginx/sites-available/default ]]; then
    ln -s /etc/nginx/sites-available/default /etc/nginx/sites-enabled/default 2>/dev/null || true
  fi
  if nginx -t 2>/dev/null; then
    log "Reload Nginx..."
    systemctl reload nginx 2>/dev/null || systemctl restart nginx 2>/dev/null || true
  else
    warn "nginx -t falló (probable config incompleta), se arreglará en el re-deploy"
  fi
else
  log "Conservando Nginx (--keep-nginx)"
fi

# ── 3. Borrar instalación ────────────────────────────────────────────────
step "3/6 — Borrando $INSTALL_DIR y usuario"

if [[ -d "$INSTALL_DIR" ]]; then
  log "Borrando $INSTALL_DIR ..."
  # No borrar REPO_SRC aunque sea subcarpeta (protección)
  if [[ "$INSTALL_DIR" == "/tmp/gpx_render_service"* ]]; then
    err "INSTALL_DIR dentro de REPO_SRC — abortando para no borrar el origen"
    exit 1
  fi
  rm -rf "$INSTALL_DIR"
  log "✓ Borrado"
else
  log "$INSTALL_DIR no existe, nada que borrar"
fi

# Usuario (solo si no tiene procesos)
if id gpxrender &>/dev/null; then
  if pgrep -u gpxrender &>/dev/null; then
    warn "Usuario gpxrender aún tiene procesos, matando..."
    pkill -u gpxrender || true
    sleep 1
  fi
  log "Borrando usuario gpxrender..."
  userdel -r gpxrender 2>/dev/null || userdel gpxrender 2>/dev/null || deluser --remove-home gpxrender 2>/dev/null || true
fi

# Logs viejos del servicio
journalctl --vacuum-size=50M 2>/dev/null || true
rm -f /var/log/gpx_cleanup.log 2>/dev/null || true

# ── 4. Limpieza opcional (swap / tmp / certs) ────────────────────────────
step "4/6 — Limpieza opcional"

if [[ $KEEP_SWAP -eq 1 ]]; then
  log "Conservando swap (--keep-swap)"
else
  log "Swap se conserva (recomendado en 826 MiB) — usa --keep-swap para asegurar"
  # No borramos /swapfile por defecto, es útil. Solo informar:
  if swapon --show | grep -q swap; then
    log "Swap activo: $(swapon --show --noheadings | awk '{print $1, $3}')"
  fi
fi

# Limpiar pip cache y temporales para liberar disco (3.1 GB escaso)
log "Limpiando caches temporales..."
rm -rf /tmp/gpxrender_* /tmp/gpxmoments_* /tmp/tmp.* 2>/dev/null || true
pip cache purge 2>/dev/null || true
apt-get clean 2>/dev/null || true
log "Disco libre tras limpieza: $(df -h / | awk 'NR==2{print $4}')"

# ── 5. Verificación pre-deploy ───────────────────────────────────────────
step "5/6 — Verificación pre-despliegue"

if [[ ! -d "$REPO_SRC/app" ]]; then
  err "No se encuentra $REPO_SRC/app — el origen fue borrado"
  err "Re-sube el proyecto: scp -r gpx_render_service root@IP:/tmp/"
  if [[ $PURGE_ONLY -eq 1 ]]; then
    log "--purge-only: no se re-desplegará, saliendo"
    exit 0
  else
    exit 1
  fi
fi

log "Origen OK: $REPO_SRC"
echo "  app/config.py: $(grep -c "_clean_env" "$REPO_SRC/app/config.py" 2>/dev/null || echo 0) helpers (esperado >0 = fix aplicado)"
echo "  deploy/deploy.sh: $(grep -c "exclude='data'" "$REPO_SRC/deploy/deploy.sh" 2>/dev/null || echo 0) excluye data (esperado 1)"
echo "  deploy/.env.example: $(grep -c "GPX_MAX_UPLOAD_BYTES=15728640$" "$REPO_SRC/deploy/.env.example" 2>/dev/null || echo 0) línea limpia (esperado 1)"
echo ""

if [[ $(grep -c "_clean_env" "$REPO_SRC/app/config.py" 2>/dev/null || echo 0) -eq 0 ]]; then
  warn "¡app/config.py sin fix! Sube la versión corregida o el deploy fallará igual"
  if [[ $YES -eq 0 ]]; then
    read -p "¿Continuar de todos modos? [y/N] " -n 1 -r; echo
    [[ $REPLY =~ ^[Yy]$ ]] || exit 1
  fi
fi

if [[ $PURGE_ONLY -eq 1 ]]; then
  step "6/6 — PURGADO COMPLETO (sin re-despliegue)"
  echo -e "${GREEN}✓ Todo borrado. Para re-desplegar:${NC}"
  echo "  sudo $REPO_SRC/deploy/deploy.sh $([[ -n "$DOMAIN" ]] && echo "--domain $DOMAIN") $([[ -n "$EMAIL" ]] && echo "--email $EMAIL")"
  exit 0
fi

# ── 6. Re-despliegue limpio ───────────────────────────────────────────────
step "6/6 — Re-desplegando desde cero (deploy.sh con todos los fixes)"

DEPLOY_ARGS=()
if [[ -n "$DOMAIN" ]]; then DEPLOY_ARGS+=(--domain "$DOMAIN"); fi
if [[ -n "$EMAIL" ]]; then DEPLOY_ARGS+=(--email "$EMAIL"); fi
DEPLOY_ARGS+=(--src "$REPO_SRC")

log "Ejecutando: $REPO_SRC/deploy/deploy.sh ${DEPLOY_ARGS[*]}"
chmod +x "$REPO_SRC/deploy/deploy.sh"
exec "$REPO_SRC/deploy/deploy.sh" "${DEPLOY_ARGS[@]}"
