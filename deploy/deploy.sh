#!/usr/bin/env bash
# ==============================================================================
# CUMBRE — Script de despliegue automático para VPS PiensaSolution
# 826 MiB RAM / 1 CPU AMD EPYC / 3.1 GB disco / Ubuntu 22.04 / Debian 12
#
# Objetivo: Frontend + Backend FastAPI en un solo servicio systemd + Nginx
# con optimización de memoria (1 worker, 1 render concurrente, swap, límites)
#
# Uso:
#   1. Sube el proyecto a la VPS:
#        scp -r gpx_render_service/ root@IP:/tmp/gpx_render_service
#      o clona:
#        git clone https://github.com/TU_USUARIO/gpx_render_service.git /tmp/gpx_render_service
#   2. Ejecuta:
#        chmod +x /tmp/gpx_render_service/deploy/deploy.sh
#        sudo /tmp/gpx_render_service/deploy/deploy.sh
#   3. O con dominio + SSL:
#        sudo /tmp/gpx_render_service/deploy/deploy.sh --domain cumbre.ejemplo.com --email admin@ejemplo.com
#
# Re-ejecutable: es idempotente, puedes lanzarlo de nuevo para actualizar.
# ==============================================================================

set -euo pipefail

# ── Configuración ──────────────────────────────────────────────────────────
REPO_SRC="/tmp/gpx_render_service"
INSTALL_DIR="/opt/gpx_render"
DATA_DIR="$INSTALL_DIR/data"
VENV_DIR="$INSTALL_DIR/venv"
DOMAIN=""
EMAIL=""
SKIP_SWAP=0
SKIP_NGINX=0
ENABLE_SSL=0

# Colores
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
log()  { echo -e "${GREEN}[deploy]${NC} $*"; }
warn() { echo -e "${YELLOW}[warn]${NC} $*"; }
err()  { echo -e "${RED}[error]${NC} $*" >&2; }
step() { echo -e "\n${CYAN}━━━ $* ━━━${NC}\n"; }

# ── Argumentos ────────────────────────────────────────────────────────────
while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="$2"; ENABLE_SSL=1; shift 2;;
    --email)  EMAIL="$2"; shift 2;;
    --no-swap)  SKIP_SWAP=1; shift;;
    --no-nginx) SKIP_NGINX=1; shift;;
    --src) REPO_SRC="$2"; shift 2;;
    --help|-h)
      echo "Uso: $0 [--domain DOMINIO] [--email EMAIL] [--no-swap] [--no-nginx] [--src RUTA]"
      exit 0;;
    *) err "Opción desconocida: $1"; exit 1;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  err "Ejecuta como root: sudo $0"
  exit 1
fi

# ── 0. Diagnóstico inicial ───────────────────────────────────────────────
step "0/8 — Diagnóstico del sistema"
echo "RAM: $(free -h | awk '/Mem:/{print $2}') — Esperado: 826 MiB"
echo "CPU: $(nproc) cores — $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | xargs)"
echo "Disco libre: $(df -h / | awk 'NR==2{print $4}') — Esperado: ~3.1 GB"
echo "OS: $(lsb_release -d 2>/dev/null | cut -f2 || cat /etc/os-release | grep PRETTY_NAME)"
if [[ -n "$DOMAIN" ]]; then
  echo "Dominio: $DOMAIN (SSL: $ENABLE_SSL)"
else
  echo "Dominio: (sin dominio — solo IP http)"
fi

AVAIL_KB=$(df --output=avail -k / | tail -1 | tr -d ' ')
if [[ $AVAIL_KB -lt 1500000 ]]; then
  warn "¡Disco muy bajo! Quedan $(numfmt --to=iec $((AVAIL_KB*1024))) libres. El deploy necesita ~800 MB."
  read -p "¿Continuar? [y/N] " -n 1 -r; echo; [[ $REPLY =~ ^[Yy]$ ]] || exit 1
fi

# ── 1. Swap (imprescindible en 826 MB) ───────────────────────────────────
if [[ $SKIP_SWAP -eq 0 ]]; then
  step "1/8 — Configurando swap (1 GB)"
  if swapon --show | grep -q swap; then
    log "Swap ya existente: $(swapon --show --noheadings | awk '{print $1, $3}')"
  elif [[ -f /swapfile ]]; then
    log "/swapfile ya existe, activando..."
    swapon /swapfile || true
  else
    log "Creando /swapfile de 1 GB (puede tardar 30s)..."
    fallocate -l 1G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=1024 status=progress
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
    # Tuning para VPS pequeña: usar swap pronto, no demasiado agresivo
    sysctl vm.swappiness=20
    sysctl vm.vfs_cache_pressure=50
    echo "vm.swappiness=20" >> /etc/sysctl.conf
    echo "vm.vfs_cache_pressure=50" >> /etc/sysctl.conf
    log "Swap activado: $(free -h | awk '/Swap:/{print $2}')"
  fi
else
  warn "Saltando swap (--no-swap)"
fi

# ── 2. Dependencias del sistema ───────────────────────────────────────────
step "2/8 — Instalando dependencias (ffmpeg, python, nginx...)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq \
  python3 python3-venv python3-pip python3-dev \
  ffmpeg libegl1 libgl1-mesa-dri libglib2.0-0 \
  nginx certbot python3-certbot-nginx \
  git curl htop nano logrotate \
  2>&1 | grep -E "Setting up|error" | head -20 || true

log "ffmpeg: $(ffmpeg -version 2>&1 | head -1)"
log "python: $(python3 --version)"
log "nginx: $(nginx -v 2>&1)"

# Verificar EGL (necesario para terrain3d sin pantalla)
if ldconfig -p | grep -q libEGL; then
  log "EGL OK: $(ldconfig -p | grep libEGL | head -1)"
else
  warn "libEGL no encontrada — terrain3d usará CPU (más lento pero funciona)"
fi

# ── 3. Usuario y directorios ───────────────────────────────────────────────
step "3/8 — Creando usuario gpxrender y directorios"

if ! id gpxrender &>/dev/null; then
  useradd -r -m -d /opt/gpx_render -s /bin/bash gpxrender
  log "Usuario gpxrender creado"
else
  log "Usuario gpxrender ya existe"
fi

# Si el repo está en /tmp, copiarlo a /opt (excluyendo datos persistentes)
mkdir -p "$INSTALL_DIR"
if [[ -d "$REPO_SRC/app" ]]; then
  log "Copiando $REPO_SRC → $INSTALL_DIR ..."
  # IMPORTANTE: excluir data/venv/.env para no borrarlos en re-deploy (--delete los borraría)
  rsync -a --delete \
    --exclude='.git' --exclude='__pycache__' --exclude='.venv' --exclude='venv' \
    --exclude='data' --exclude='.env' \
    --exclude='demo_output.mp4' --exclude='*.mp4' --exclude='*.part' \
    --exclude='gpx_render.db' --exclude='gpx_render_output' \
    "$REPO_SRC"/ "$INSTALL_DIR"/
else
  err "No se encuentra $REPO_SRC/app — ¿has subido el proyecto a $REPO_SRC?"
  err "O usa --src /ruta/al/proyecto"
  exit 1
fi

# Crear directorios de datos persistentes DESPUÉS del rsync (para que --delete no los borre)
mkdir -p "$DATA_DIR/output" "$DATA_DIR/tile_cache"

chown -R gpxrender:gpxrender "$INSTALL_DIR"
chmod 750 "$INSTALL_DIR"
chmod 700 "$DATA_DIR"

# ── 4. Entorno Python (venv) ─────────────────────────────────────────────
step "4/8 — Creando venv e instalando dependencias Python"

if [[ ! -f "$VENV_DIR/bin/activate" ]]; then
  sudo -u gpxrender python3 -m venv "$VENV_DIR"
fi
# Optimizar pip para RAM baja: sin cache, sin build isolation extra
sudo -u gpxrender bash -c "
  source $VENV_DIR/bin/activate
  pip install --upgrade pip --no-cache-dir -q
  pip install --no-cache-dir -r $INSTALL_DIR/requirements.txt -q
  echo '✓ Instalado:' && pip freeze | grep -E 'fastapi|uvicorn|numpy|scipy|pillow|moderngl'
"

# ── 5. Configuración (.env) ───────────────────────────────────────────────
step "5/8 — Configurando .env"

if [[ -f "$INSTALL_DIR/.env" ]]; then
  warn ".env ya existe — no se sobrescribe. Edita manualmente si necesitas:"
  warn "  nano $INSTALL_DIR/.env"
else
  cp "$INSTALL_DIR/deploy/.env.example" "$INSTALL_DIR/.env"
  # Generar claves aleatorias si no se proveyeron
  if ! grep -q "GPX_API_KEYS=." "$INSTALL_DIR/.env"; then
    ADMIN_PASS=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)
    # Formato: usuario:clave:rol  — la primera cuenta creada es admin, pero GPX_API_KEYS permite admin directo
    echo "Generando clave admin inicial..."
    # Nota: el usuario puede crear cuentas vía web; esta clave es para API/scripting
    sed -i "s|^GPX_API_KEYS=.*|GPX_API_KEYS=admin:${ADMIN_PASS}:admin|" "$INSTALL_DIR/.env"
    echo ""
    log "╔════════════════════════════════════════════════════════╗"
    log "║  Clave admin generada: admin:${ADMIN_PASS}            "
    log "║  Guárdala — se muestra solo una vez.                 ║"
    log "║  Usa: curl -H 'X-API-Key: ${ADMIN_PASS}' ...        ║"
    log "╚════════════════════════════════════════════════════════╝"
    echo ""
  fi
  if [[ -n "$DOMAIN" ]]; then
    sed -i "s|^GPX_DOMAIN=.*|GPX_DOMAIN=$DOMAIN|" "$INSTALL_DIR/.env"
  fi
  chown gpxrender:gpxrender "$INSTALL_DIR/.env"
  chmod 640 "$INSTALL_DIR/.env"
  log ".env creado en $INSTALL_DIR/.env"
fi

# Mostrar configuración efectiva
echo ""
echo "Configuración de memoria (optimizada 826 MiB):"
grep -E "^GPX_MAX|^GPX_IMAGERY_MAX|^GPX_TERRAIN|^UVICORN|GPX_CINEMATIC" "$INSTALL_DIR/.env" | sed 's/^/  /'

# ── 6. Systemd service ────────────────────────────────────────────────────
step "6/8 — Instalando servicio systemd"

cp "$INSTALL_DIR/deploy/systemd/gpxrender.service" /etc/systemd/system/gpxrender.service
# Sustituir rutas si INSTALL_DIR cambió (por defecto ya es /opt/gpx_render)
sed -i "s|/opt/gpx_render|$INSTALL_DIR|g" /etc/systemd/system/gpxrender.service

systemctl daemon-reload
systemctl enable gpxrender.service
# Reiniciar (o iniciar) el servicio
if systemctl is-active --quiet gpxrender; then
  log "Reiniciando gpxrender..."
  systemctl restart gpxrender
else
  log "Iniciando gpxrender..."
  systemctl start gpxrender
fi

sleep 2
if systemctl is-active --quiet gpxrender; then
  log "✓ Servicio activo (PID $(systemctl show -p MainPID --value gpxrender))"
else
  err "El servicio no arrancó. Logs:"
  journalctl -u gpxrender -n 50 --no-pager
  exit 1
fi

# ── 7. Nginx ──────────────────────────────────────────────────────────────
if [[ $SKIP_NGINX -eq 0 ]]; then
  step "7/8 — Configurando Nginx"

  # Cache de teselas (añadir si no existe)
  if ! grep -q "proxy_cache_path.*tiles" /etc/nginx/nginx.conf; then
    sed -i '/http {/a \    proxy_cache_path /var/cache/nginx/tiles levels=1:2 keys_zone=tile_cache:10m inactive=7d max_size=50m use_temp_path=off;' /etc/nginx/nginx.conf
    mkdir -p /var/cache/nginx/tiles
    chown www-data:www-data /var/cache/nginx/tiles
    log "Cache de teselas Nginx configurado (50 MB)"
  fi

  # Copiar config del sitio (con o sin dominio)
  if [[ -n "$DOMAIN" ]]; then
    log "Modo dominio: $DOMAIN -> HTTPS"
    cp "$INSTALL_DIR/deploy/nginx/cumbre.conf" /etc/nginx/sites-available/cumbre
    sed -i "s/cumbre\.ejemplo\.com/$DOMAIN/g" /etc/nginx/sites-available/cumbre
  else
    warn "Sin dominio - modo IP (HTTP solo, sin SSL)"
    if [[ -f "$INSTALL_DIR/deploy/nginx/cumbre-http-only.conf" ]]; then
      cp "$INSTALL_DIR/deploy/nginx/cumbre-http-only.conf" /etc/nginx/sites-available/cumbre
      log "Plantilla HTTP-only instalada"
    else
      cp "$INSTALL_DIR/deploy/nginx/cumbre.conf" /etc/nginx/sites-available/cumbre
      IP=$(curl -s ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')
      sed -i "s/cumbre\.ejemplo\.com/$IP/g" /etc/nginx/sites-available/cumbre
      warn "cumbre-http-only.conf no encontrada, usando fallback con IP $IP"
    fi
  fi

  ln -sf /etc/nginx/sites-available/cumbre /etc/nginx/sites-enabled/cumbre
  # Deshabilitar default si molesta
  rm -f /etc/nginx/sites-enabled/default

  nginx -t && systemctl reload nginx || systemctl restart nginx
  log "✓ Nginx recargado"

  # ── 8. SSL con Let's Encrypt (solo si hay dominio) ────────────────────
  if [[ $ENABLE_SSL -eq 1 && -n "$DOMAIN" && -n "$EMAIL" ]]; then
    step "8/8 — Obteniendo certificado SSL para $DOMAIN"
    if [[ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]]; then
      log "Certificado ya existe, renovando si toca..."
      certbot renew --nginx -q || true
    else
      certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --email "$EMAIL" --redirect
      log "✓ Certificado obtenido"
    fi
    # Auto-renovación (ya viene con systemd timer en Ubuntu 22.04, pero asegurar)
    systemctl enable certbot.timer 2>/dev/null || echo "0 3 * * * certbot renew --nginx --quiet" | crontab -
  elif [[ $ENABLE_SSL -eq 1 && -z "$EMAIL" ]]; then
    warn "Dominio sin email — SSL no se puede obtener. Usa --email admin@tu.dominio"
    step "8/8 — Saltando SSL (falta email)"
  else
    step "8/8 — Saltando SSL (sin dominio o --no-nginx)"
  fi
else
  warn "Saltando Nginx (--no-nginx). Acceso directo: http://IP:8000"
  step "8/8 — Saltando Nginx/SSL"
fi

# ── Resumen final ─────────────────────────────────────────────────────────
echo ""
echo -e "${GREEN}╔════════════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║  ✓ Despliegue completado                                  ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════════════════════════╝${NC}"
echo ""
echo "Servicio:  systemctl status gpxrender  | journalctl -u gpxrender -f"
echo "Health:    curl http://127.0.0.1:8000/health"
if [[ $SKIP_NGINX -eq 0 ]]; then
  if [[ -n "$DOMAIN" ]]; then
    echo "URL:       https://$DOMAIN  (Nginx → 127.0.0.1:8000)"
  else
    IP=$(curl -s ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')
    echo "URL:       http://$IP  (Nginx → 127.0.0.1:8000)"
  fi
else
  echo "URL:       http://$(hostname -I | awk '{print $1}'):8000"
fi
echo "Datos:     $DATA_DIR"
echo "Env:       $INSTALL_DIR/.env  (editar y systemctl restart gpxrender)"
echo "RAM uso:   $(ps -o rss= -p $(systemctl show -p MainPID --value gpxrender) 2>/dev/null | awk '{print $1/1024 \" MB\"}') (límite 700 MB)"
echo ""
echo "Prueba:"
echo "  curl http://127.0.0.1:8000/health"
if grep -q "GPX_API_KEYS=." "$INSTALL_DIR/.env"; then
  KEY=$(grep GPX_API_KEYS "$INSTALL_DIR/.env" | cut -d: -f2 | cut -d, -f1)
  echo "  curl -H 'X-API-Key: $KEY' -F file=@sample_mountain.gpx -F resolution=720p http://127.0.0.1:8000/api/v1/render-gpx"
fi
echo ""
warn "IMPORTANTE para 826 MiB:"
echo "  • No subas vídeos >720p — 1080p puede hacer OOM"
echo "  • Si ves 'Killed' en logs, cambia a GPX_RENDER_ENGINE=simulated en .env"
echo "  • Limpieza automática: ver deploy/cleanup.sh (cron diario)"
echo ""
