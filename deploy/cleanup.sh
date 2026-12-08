#!/usr/bin/env bash
# cleanup.sh — Limpieza periódica para VPS con 3.1 GB disco
# Ejecutar vía cron: 0 4 * * * /opt/gpx_render/deploy/cleanup.sh >> /var/log/gpx_cleanup.log 2>&1
set -euo pipefail

DATA_DIR="/opt/gpx_render/data"
OUTPUT_DIR="$DATA_DIR/output"
TILE_CACHE="$DATA_DIR/tile_cache"
MAX_OUTPUT_MB=800   # deja 2 GB libres mínimo (3.1 GB - 800 MB = 2.3 GB)
MAX_TILE_MB=400    # límite LRU ya aplica, pero forzamos aquí también
LOG="/var/log/gpx_cleanup.log"

log() { echo "[$(date '+%Y-%m-%d %H:%M')] $*" | tee -a "$LOG"; }

log "━━━ Limpieza GPX Render ━━━"

# 1. Vídeos antiguos (>7 días) — borrar JSON+MP4 huérfanos
if [[ -d "$OUTPUT_DIR" ]]; then
  OLD=$(find "$OUTPUT_DIR" -name "*.mp4" -mtime +7 2>/dev/null | wc -l)
  if [[ $OLD -gt 0 ]]; then
    log "Borrando $OLD vídeos >7 días de $OUTPUT_DIR"
    find "$OUTPUT_DIR" -name "*.mp4" -mtime +7 -delete
    find "$OUTPUT_DIR" -name "*.json" -mtime +7 -delete
    find "$OUTPUT_DIR" -name "*.mp4.part" -mtime +1 -delete
  fi
  # Si sigue por encima de MAX_OUTPUT_MB, borrar los más antiguos por tamaño
  USED_MB=$(du -sm "$OUTPUT_DIR" 2>/dev/null | awk '{print $1}')
  if [[ $USED_MB -gt $MAX_OUTPUT_MB ]]; then
    TO_DEL=$((USED_MB - MAX_OUTPUT_MB))
    log "Output ocupa ${USED_MB} MB (límite ${MAX_OUTPUT_MB} MB) — borrando ${TO_DEL} MB más antiguos"
    # Borrar por fecha (más antiguos primero) hasta bajar del límite
    find "$OUTPUT_DIR" -name "*.mp4" -printf '%T@ %p\n' | sort -n | while read -r ts f; do
      [[ $USED_MB -le $MAX_OUTPUT_MB ]] && break
      j="${f%.mp4}.json"
      rm -f "$f" "$j"
      USED_MB=$(du -sm "$OUTPUT_DIR" | awk '{print $1}')
      log "  borrado $(basename "$f") → ${USED_MB} MB"
    done
  fi
  log "Output actual: $(du -sh "$OUTPUT_DIR" 2>/dev/null | awk '{print $1}') en $(ls -1 "$OUTPUT_DIR" 2>/dev/null | wc -l) archivos"
fi

# 2. Caché de teselas (LRU 2 GB en app, pero forzamos 400 MB aquí)
if [[ -d "$TILE_CACHE" ]]; then
  USED_MB=$(du -sm "$TILE_CACHE" 2>/dev/null | awk '{print $1}')
  if [[ $USED_MB -gt $MAX_TILE_MB ]]; then
    log "Tile cache ${USED_MB} MB > ${MAX_TILE_MB} MB — purgando LRU"
    # Borrar archivos más antiguos por mtime hasta bajar del límite
    find "$TILE_CACHE" -type f -printf '%T@ %p\n' | sort -n | while read -r ts f; do
      [[ $USED_MB -le $MAX_TILE_MB ]] && break
      rm -f "$f"
      # Recalcular cada 50 archivos para no ser lento
    done
    log "Tile cache tras purga: $(du -sh "$TILE_CACHE" | awk '{print $1}')"
  fi
fi

# 3. Logs de systemd (limitados a 100 MB)
journalctl --vacuum-size=100M 2>/dev/null || true
log "Journal: $(journalctl --disk-usage 2>/dev/null | head -1)"

# 4. Disco libre
log "Disco libre: $(df -h / | awk 'NR==2{print $4}') de $(df -h / | awk 'NR==2{print $2}')"

log "✓ Limpieza terminada"
