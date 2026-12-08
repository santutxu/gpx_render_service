#!/usr/bin/env bash
# optimize.sh — Ajustes de memoria para VPS 826 MiB (ejecutar tras deploy.sh si hay OOM)
set -euo pipefail

ENV_FILE="/opt/gpx_render/.env"
SERVICE="gpxrender"

green() { echo -e "\033[0;32m$*\033[0m"; }
yellow() { echo -e "\033[1;33m$*\033[0m"; }

if [[ $EUID -ne 0 ]]; then echo "Ejecuta como root: sudo $0"; exit 1; fi

echo "Optimización de memoria para 826 MiB VPS"
echo "========================================"
free -h
echo ""
echo "Config actual:"
grep -E "^GPX_MAX|^GPX_IMAGERY|^GPX_TERRAIN|^GPX_CINEMATIC" "$ENV_FILE" 2>/dev/null | sed 's/^/  /' || echo "  (no .env aún)"
echo ""

PS3="Elige perfil: "
select perfil in "Ultra-ligero (simulated, 200 MB)" "Ligero (terrain3d reducido, 400 MB)" "Equilibrado (terrain3d 720p, 600 MB)" "Ver logs" "Salir"; do
  case $perfil in
    "Ultra-ligero (simulated, 200 MB)")
      yellow "→ Cambiando a simulated (sin 3D, sin red, sin OpenGL)..."
      sed -i 's/^GPX_RENDER_ENGINE=.*/GPX_RENDER_ENGINE=simulated/' "$ENV_FILE"
      sed -i 's/^GPX_IMAGERY_MAX_PX=.*/GPX_IMAGERY_MAX_PX=1024/' "$ENV_FILE"
      sed -i 's/^GPX_TERRAIN_MESH_MAX=.*/GPX_TERRAIN_MESH_MAX=80/' "$ENV_FILE"
      sed -i 's/^GPX_CINEMATIC_ENABLED=.*/GPX_CINEMATIC_ENABLED=0/' "$ENV_FILE"
      sed -i 's/^GPX_MIN_VIDEO_SECONDS=.*/GPX_MIN_VIDEO_SECONDS=8/' "$ENV_FILE"
      sed -i 's/^GPX_MAX_VIDEO_SECONDS=.*/GPX_MAX_VIDEO_SECONDS=30/' "$ENV_FILE"
      green "✓ Perfil ultra-ligero aplicado. Reiniciando..."
      systemctl restart $SERVICE; sleep 2; systemctl status $SERVICE --no-pager | head -15
      break;;
    "Ligero (terrain3d reducido, 400 MB)")
      yellow "→ Perfil ligero terrain3d..."
      sed -i 's/^GPX_RENDER_ENGINE=.*/GPX_RENDER_ENGINE=terrain3d/' "$ENV_FILE"
      sed -i 's/^GPX_IMAGERY_MAX_PX=.*/GPX_IMAGERY_MAX_PX=1536/' "$ENV_FILE"
      sed -i 's/^GPX_TERRAIN_MESH_MAX=.*/GPX_TERRAIN_MESH_MAX=120/' "$ENV_FILE"
      sed -i 's/^GPX_CINEMATIC_ENABLED=.*/GPX_CINEMATIC_ENABLED=0/' "$ENV_FILE"
      green "✓ Perfil ligero aplicado."
      systemctl restart $SERVICE
      break;;
    "Equilibrado (terrain3d 720p, 600 MB)")
      yellow "→ Perfil equilibrado (default optimizado)..."
      sed -i 's/^GPX_RENDER_ENGINE=.*/GPX_RENDER_ENGINE=terrain3d/' "$ENV_FILE"
      sed -i 's/^GPX_IMAGERY_MAX_PX=.*/GPX_IMAGERY_MAX_PX=2048/' "$ENV_FILE"
      sed -i 's/^GPX_TERRAIN_MESH_MAX=.*/GPX_TERRAIN_MESH_MAX=180/' "$ENV_FILE"
      sed -i 's/^GPX_CINEMATIC_ENABLED=.*/GPX_CINEMATIC_ENABLED=0/' "$ENV_FILE"
      green "✓ Perfil equilibrado aplicado."
      systemctl restart $SERVICE
      break;;
    "Ver logs")
      journalctl -u $SERVICE -n 30 --no-pager
      echo "--- RAM ---"; ps -o pid,rss,cmd --sort=-rss | head -10
      echo "--- Disco ---"; df -h /; du -sh /opt/gpx_render/data/* 2>/dev/null
      ;;
    "Salir") break;;
  esac
done

echo ""
green "Hecho. Verifica: curl http://127.0.0.1:8000/health && free -h"
