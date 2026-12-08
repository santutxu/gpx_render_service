# Guía de despliegue — Cumbre en VPS PiensaSolution (826 MiB / 1 CPU / 3.1 GB)

> **Frontend + Backend FastAPI en un solo servicio systemd + Nginx + SSL**
> Optimizado para no hacer OOM en 826 MiB y no llenar 3.1 GB de disco.

---

## 0. Resumen de la arquitectura

```
Internet (443/80)
    │
    ▼
 Nginx (PiensaSolution VPS, 20 MB RAM)
    │  - SSL Let's Encrypt
    │  - gzip, rate-limit, cache teselas 50 MB
    │  - proxy → 127.0.0.1:8000 con buffers pequeños
    │
    ▼
 Uvicorn 1 worker (FastAPI app/main.py, ~150 MB base)
    │
    ├── /api/v1/render-gpx → JobStore (RAM) → RenderPipeline (1 concurrente)
    │                          └── terrain3d (2048px textura, malla 180) o simulated
    │                          └── StreamingVideoCompiler → FFmpeg ultrafast → /opt/gpx_render/data/output/*.mp4
    ├── /api/v1/videos, /auth/*, /tiles/* (proxy caché)
    └── /static/* (SPA Cumbre: index.html + app.js/css, sin build)
    │
    ▼
 Disco: /opt/gpx_render/data/
    ├── output/      (MP4 + JSON, límite 800 MB, purga >7 días)
    └── tile_cache/  (teselas satélite/relieve, LRU 400 MB)
```

**Frontend** no es un build separado: son 3 ficheros estáticos servidos por FastAPI (`app/static/`). No necesitas Node ni `npm run build`.

---

## 1. Requisitos de la VPS

| Recurso | Especificación PiensaSolution | Uso real | Margen |
|---------|------------------------------|----------|--------|
| RAM | 826 MiB | OS 180 MB + Nginx 20 MB + Uvicorn base 150 MB + 1 render 350 MB = **700 MB** | 126 MB libre |
| CPU | 1× AMD EPYC | 1 render concurrente (90% quota systemd) | Evita colas |
| Disco | 3.1 GB libres | OS+deps 1.2 GB + venv 0.5 GB + output 0.8 GB + tiles 0.4 GB = **2.9 GB** | 200 MB libre |
| OS | Ubuntu 22.04 / Debian 12 | Requiere `libegl1 libgl1-mesa-dri` para 3D |  |

> ⚠️ **Sin swap, hará OOM.** El script crea 1 GB swap automáticamente.

---

## 2. Despliegue automático (recomendado, 4 minutos)

### 2.1. Subir el proyecto a la VPS

**Opción A — desde tu PC (Windows/Linux):**
```powershell
# PowerShell / CMD

scp -r gpx_render_service root@5.250.186.36:/tmp

scp -r gpx_render_service/deploy/.env.example root@5.250.186.36:/tmp/gpx_render_service/deploy/.env.example
```

**Opción B — clonar directamente en la VPS:**
```bash
ssh root@TU_IP
git clone https://github.com/TU_USUARIO/gpx_render_service.git /tmp/gpx_render_service
# o si lo tienes en GitLab/Gitea de PiensaSolution, usa esa URL
```

### 2.2. Ejecutar el script

**Sin dominio (solo IP, HTTP):**
```bash
chmod +x /tmp/gpx_render_service/deploy/deploy.sh
sudo /tmp/gpx_render_service/deploy/deploy.sh
```

**Con dominio + SSL (recomendado):**
```bash
# Requiere que el DNS ya apunte a la IP de la VPS
sudo /tmp/gpx_render_service/deploy/deploy.sh \
  --domain https://5.250.186.36.nip.io \
  --email ander.elorduy@gmail.com
```

**Qué hace el script (8 pasos, idempotente):**
1. Verifica RAM/disco/CPU.
2. Crea **swap 1 GB** + tuning `swappiness=20`.
3. `apt install` ffmpeg, libegl, nginx, certbot, python3-venv.
4. Crea usuario `gpxrender` y copia a `/opt/gpx_render`.
5. Crea `venv` e instala `requirements.txt` sin cache (ahorra RAM/disco).
6. Genera `.env` optimizado desde `deploy/.env.example` + clave admin aleatoria.
7. Instala `systemd/gpxrender.service` (1 worker, MemoryMax 700M, CPU 90%).
8. Configura Nginx + obtiene SSL con Certbot.

### 2.3. Verificar

```bash
systemctl status gpxrender
curl http://127.0.0.1:8000/health
# Debe responder: {"status":"ok","version":"...","ffmpeg_available":true,"render_engine":"terrain3d"}

curl http://localhost/health          # vía Nginx
journalctl -u gpxrender -f            # logs en vivo
```

Abre en navegador: `https://cumbre.tudominio.com` o `http://TU_IP`

---

## 3. Configuración post-despliegue

### 3.1. Crear tu primera cuenta

1. Ve a `https://TU_DOMINIO` → **Registro**.
2. La primera cuenta creada es **administradora** automáticamente.
3. Ve a `/users` para crear más usuarios o a `/keys` para generar API keys.

O vía API:
```bash
# Registrar
curl -X POST http://127.0.0.1:8000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"ana","password":"clave-segura-min12chars"}'

# Login → cookie
curl -X POST http://127.0.0.1:8000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"ana","password":"clave-segura-min12chars"}' -c cookies.txt

# Probar render
curl -b cookies.txt -F file=@sample_mountain.gpx -F resolution=720p \
  http://127.0.0.1:8000/api/v1/render-gpx
```

### 3.2. Editar `.env` (si necesitas cambiar algo)

```bash
nano /opt/gpx_render/.env
systemctl restart gpxrender
```

Variables clave para tu VPS:

| Variable | Valor 826 MiB | Qué pasa si lo subes |
|----------|---------------|----------------------|
| `GPX_MAX_CONCURRENT_RENDERS=1` | Solo 1 render | 2 = OOM garantizado |
| `GPX_IMAGERY_MAX_PX=2048` | Textura ligera | 6144 = 4× más RAM |
| `GPX_TERRAIN_MESH_MAX=180` | Malla ligera | 480 = 3× más RAM |
| `GPX_FFMPEG_PRESET=ultrafast` | Menos CPU/RAM | medium = más lento pero mejor compresión |
| `GPX_CINEMATIC_ENABLED=0` | Sin intro/outro | 1 = +210 frames (30% más RAM/disco) |
| `GPX_MAX_QUEUED_RENDERS=2` | Cola corta | 8 = acumula trabajos en RAM |

Ver lista completa en `deploy/.env.example` (35 vars documentadas).

---

## 4. Optimización de memoria (si ves OOM o `Killed`)

### 4.1. Script interactivo

```bash
sudo /opt/gpx_render/deploy/optimize.sh
# Elige:
# 1) Ultra-ligero (simulated, 200 MB) — sin 3D, siempre funciona
# 2) Ligero (terrain3d 1536px, 400 MB)
# 3) Equilibrado (terrain3d 2048px, 600 MB) — default
# 4) Ver logs + RAM/disco
```

### 4.2. Diagnóstico manual

```bash
# ¿Quién consume RAM?
ps aux --sort=-%mem | head -10
free -h
journalctl -u gpxrender -n 50 | grep -i "killed\|oom\|memory"

# ¿Cuánto ocupa cada cosa?
du -sh /opt/gpx_render/data/*
du -sh /opt/gpx_render/venv
df -h

# ¿EGL funciona? (si falla, terrain3d usará CPU lento)
python3 -c "import moderngl; print(moderngl.create_context(standalone=True, backend='egl'))" 
```

### 4.3. Tabla de consumo por motor

| Motor | RAM por render | Calidad | Requisito | Cuándo usar |
|-------|----------------|---------|-----------|-------------|
| `terrain3d` 2048/180 | ~350 MB | 3D real 720p | EGL + internet | Default optimizado |
| `terrain3d` 1536/120 | ~220 MB | 3D suave | EGL + internet | Si ves picos de RAM |
| `terrain3d` 6144/480 | ~900 MB | 3D ultra | EGL + internet | ❌ No cabe en 826 MB |
| `simulated` | ~50 MB | Mapa 2D plano | Nada | Fallback si OOM |

Para cambiar sin reiniciar todo:
```bash
# En .env:
GPX_RENDER_ENGINE=simulated
systemctl restart gpxrender
```

---

## 5. Gestión del disco (3.1 GB es poco)

**El script ya instala limpieza automática.** Pero debes entender los límites:

- **Output**: 800 MB máx (cron diario borra >7 días, luego los más antiguos).
- **Tile cache**: 400 MB máx (LRU en app a 2 GB, pero forzado a 400 MB por cron).
- **Logs**: journald 100 MB máx.

**Activar cron de limpieza (ya lo hace deploy.sh, pero verifica):**
```bash
crontab -l | grep cleanup || (crontab -l 2>/dev/null; echo "0 4 * * * /opt/gpx_render/deploy/cleanup.sh >> /var/log/gpx_cleanup.log 2>&1") | crontab -
cat /etc/logrotate.conf | grep -q gpxrender || cat >> /etc/logrotate.d/gpxrender <<'EOF'
/opt/gpx_render/data/output/*.log
/var/log/nginx/cumbre*.log {
    weekly
    rotate 2
    compress
    missingok
    notifempty
}
EOF
```

**Si el disco se llena:**
```bash
df -h /
du -sh /opt/gpx_render/data/* | sort -rh | head -10
# Borrar vídeos viejos manualmente:
ls -lt /opt/gpx_render/data/output/*.mp4 | tail -10
rm /opt/gpx_render/data/output/VID_ID.mp4 /opt/gpx_render/data/output/VID_ID.json
# Vaciar caché de teselas (se regenera):
rm -rf /opt/gpx_render/data/tile_cache/*
systemctl restart gpxrender
```

---

## 6. Actualizar el código

```bash
# Opción A: re-ejecutar deploy.sh con nuevo código en /tmp
scp -r gpx_render_service root@IP:/tmp/
sudo /tmp/gpx_render_service/deploy/deploy.sh
# Preserva .env y datos, solo actualiza código y reinicia

# Opción B: git pull (si clonaste con git)
ssh root@IP
cd /opt/gpx_render
sudo -u gpxrender git pull
sudo -u gpxrender /opt/gpx_render/venv/bin/pip install -r requirements.txt --no-cache-dir -q
systemctl restart gpxrender
```

---

## 7. Alternativa Docker (no recomendada en 826 MiB)

Si ya usas Docker en la VPS y prefieres no usar systemd:

```bash
cd /tmp/gpx_render_service
cp deploy/.env.example .env
nano .env  # edita GPX_DOMAIN, GPX_API_KEYS etc.
docker compose -f deploy/docker-compose.ram-optimized.yml up -d
docker compose -f deploy/docker-compose.ram-optimized.yml logs -f
```

**Nota:** Docker añade ~100 MB overhead. En 826 MB, systemd nativo deja 126 MB libres; Docker deja solo ~25 MB → más riesgo de OOM. Usa Docker solo si ya lo necesitas para otros servicios.

---

## 8. Seguridad y mantenimiento

### 8.1. Firewall (UFW)

```bash
ufw allow 22/tcp    # SSH (¡no lo cierres!)
ufw allow 80/tcp    # HTTP
ufw allow 443/tcp   # HTTPS
ufw enable
```

### 8.2. Backups (aunque el disco es pequeño)

```bash
# Backup de DB + vídeos recientes (a tu PC)
scp root@IP:/opt/gpx_render/data/gpx_render.db ./backup-$(date +%F).db
scp -r root@IP:/opt/gpx_render/data/output ./backup-output

# O backup remoto a S3/R2 (requiere rclone):
# rclone sync /opt/gpx_render/data/output remote:cumbre-backup --max-age 7d
```

### 8.3. Monitorización ligera

```bash
# Ver estado cada 5s
watch -n 5 'echo "=== $(date) ==="; systemctl is-active gpxrender; free -h | grep -E "Mem|Swap"; df -h / | tail -1; curl -s http://127.0.0.1:8000/health | jq .'

# Alertas por email si OOM (cron cada hora)
(crontab -l 2>/dev/null; echo "0 * * * * free | awk '/Mem:/{if(\$3/\$2>0.9) system(\"echo OOM \$(date) | mail -s \\\"Cumbre RAM 90%\\\" admin@ejemplo.com\")}'") | crontab -
```

---

## 9. Solución de problemas

| Síntoma | Causa probable | Solución |
|---------|----------------|----------|
| `502 Bad Gateway` | gpxrender caído | `systemctl status gpxrender` + `journalctl -u gpxrender -n 50` |
| `Killed` en logs | OOM | `sudo /opt/gpx_render/deploy/optimize.sh` → perfil ultra-ligero |
| Vídeo falla `FFmpeg no disponible` | ffmpeg no instalado | `which ffmpeg && ffmpeg -version` → si no, re-ejecutar deploy.sh |
| Vídeo negro / sin relieve | EGL no disponible | `apt install libegl1 libgl1-mesa-dri` + `GPX_RENDER_ENGINE=simulated` como fallback |
| `No space left on device` | Disco lleno | `df -h` → `deploy/cleanup.sh` + borrar outputs viejos |
| SSL no se renueva | Certbot timer parado | `systemctl status certbot.timer` + `certbot renew --dry-run` |
| `429 too_many_attempts` | Rate limit login | Esperar 5 min (protección brute-force) |
| Teselas no cargan | Sin internet o ESRI caído | `curl https://server.arcgisonline.com` → si falla, es externo |

---

## 10. Desinstalación limpia

```bash
systemctl stop gpxrender && systemctl disable gpxrender
rm /etc/systemd/system/gpxrender.service && systemctl daemon-reload
rm /etc/nginx/sites-enabled/cumbre /etc/nginx/sites-available/cumbre
systemctl reload nginx
userdel -r gpxrender  # borra /opt/gpx_render
swapoff /swapfile && rm /swapfile && sed -i '/swapfile/d' /etc/fstab
```

---

## 11. Checklist de entrega

- [ ] VPS accesible por SSH (IP: `___ . ___ . ___ . ___`)
- [ ] Dominio DNS apuntando a IP (si aplica): `cumbre.ejemplo.com → IP`
- [ ] Deploy ejecutado: `sudo /tmp/gpx_render_service/deploy/deploy.sh --domain ... --email ...`
- [ ] `curl http://127.0.0.1:8000/health` → `ffmpeg_available:true`
- [ ] Nginx activo: `systemctl status nginx`
- [ ] SSL válido: `https://cumbre.ejemplo.com` con candado
- [ ] Primera cuenta admin creada vía web
- [ ] Prueba de render 720p OK (sample_mountain.gpx)
- [ ] Cron cleanup activo: `crontab -l`
- [ ] Backup de `.env` y `gpx_render.db` guardado fuera de la VPS

---

## 12. Archivos de despliegue incluidos

```
deploy/
├── deploy.sh              # Script principal (swap, deps, venv, systemd, nginx, ssl)
├── .env.example            # 35 vars documentadas, optimizadas 826 MiB
├── systemd/gpxrender.service # MemoryMax 700M, 1 worker, restart=always
├── nginx/cumbre.conf      # Rate-limit, gzip, cache teselas 50M, proxy buffers pequeños
├── cleanup.sh             # Cron diario: purga vídeos >7d + tile cache >400M
├── optimize.sh            # Menú interactivo para cambiar perfil de memoria
└── docker-compose.ram-optimized.yml # Alternativa Docker con limits 700M

GUIA_DESPLIEGUE_PiensaSolution.md  # Esta guía
```

¿Dudas? Revisa `journalctl -u gpxrender -f` y `nginx/error.log` — el 90% de los fallos en VPS pequeñas son OOM o disco lleno, ambos cubiertos aquí.
