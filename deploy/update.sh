#!/usr/bin/env bash
# ==============================================================================
# CUMBRE — UPDATE RÁPIDO (1 comando)
# Hace: git pull + deploy.sh + healthcheck + logs
# Uso:
#   sudo /tmp/gpx_render_service/deploy/update.sh
#   sudo /tmp/gpx_render_service/deploy/update.sh --domain cumbre.tu.dominio --email admin@tu.dominio
#   sudo /tmp/gpx_render_service/deploy/update.sh --no-git   # si subiste con scp, no hace git pull
# ==============================================================================

set -euo pipefail
REPO_SRC="/tmp/gpx_render_service"
NO_GIT=0
DOMAIN=""; EMAIL=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2;;
    --email)  EMAIL="$2"; shift 2;;
    --no-git) NO_GIT=1; shift;;
    --src) REPO_SRC="$2"; shift 2;;
    --help|-h) echo "Uso: $0 [--domain DOMINIO] [--email EMAIL] [--no-git] [--src RUTA]"; exit 0;;
    *) echo "Opción desconocida: $1" >&2; exit 1;;
  esac
done

if [[ $EUID -ne 0 ]]; then echo "Ejecuta como root: sudo $0" >&2; exit 1; fi

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; CYAN='\033[0;36m'; NC='\033[0m'
log() { echo -e "${GREEN}[update]${NC} $*"; }
warn() { echo -e "${YELLOW}[warn]${NC} $*"; }
err() { echo -e "${RED}[error]${NC} $*" >&2; }

# 1. git pull si es repo
if [[ $NO_GIT -eq 0 && -d "$REPO_SRC/.git" ]]; then
  echo -e "${CYAN}━━━ 1/3 git pull ━━━${NC}"
  git -C "$REPO_SRC" pull --ff-only || { err "git pull falló (cambios locales?). Usa --no-git si subiste con scp"; exit 1; }
  log "✓ $(git -C "$REPO_SRC" log --oneline -1)"
elif [[ $NO_GIT -eq 1 ]]; then
  echo -e "${CYAN}━━━ 1/3 saltando git pull (--no-git) ━━━${NC}"
else
  echo -e "${CYAN}━━━ 1/3 sin .git, se asume scp ━━━${NC}"
fi

# 2. deploy
echo -e "${CYAN}━━━ 2/3 deploy.sh ━━━${NC}"
DEPLOY_ARGS=(--src "$REPO_SRC")
[[ -n "$DOMAIN" ]] && DEPLOY_ARGS+=(--domain "$DOMAIN")
[[ -n "$EMAIL" ]] && DEPLOY_ARGS+=(--email "$EMAIL")
bash "$REPO_SRC/deploy/deploy.sh" "${DEPLOY_ARGS[@]}"

# 3. healthcheck
echo -e "${CYAN}━━━ 3/3 healthcheck ━━━${NC}"
for i in {1..10}; do
  if curl -sf http://127.0.0.1:8000/health >/tmp/cumbre_health.json 2>/dev/null; then
    log "✓ Backend OK:"
    cat /tmp/cumbre_health.json | python3 -m json.tool 2>/dev/null || cat /tmp/cumbre_health.json
    break
  fi
  echo -n "."; sleep 2
  if [[ $i -eq 10 ]]; then err "healthcheck falló tras 20s"; journalctl -u gpxrender -n 30 --no-pager; exit 1; fi
done

# nginx
if systemctl is-active --quiet nginx 2>/dev/null; then
  if curl -sf http://localhost/health >/dev/null 2>&1; then
    log "✓ Nginx OK → $(hostname -I | awk '{print $1}')"
  else
    warn "Nginx activo pero no responde a /health"
  fi
fi

# resumen
echo ""
echo -e "${GREEN}✓ Update completado${NC} — $(date)"
echo "  Versión: $(git -C "$REPO_SRC" log --oneline -1 2>/dev/null || echo "scp (sin git)")"
echo "  Logs: journalctl -u gpxrender -n 30 --no-pager"
echo "  Rollback: git -C $REPO_SRC log --oneline | head; git -C $REPO_SRC checkout <hash> && bash $REPO_SRC/deploy/update.sh --no-git"
