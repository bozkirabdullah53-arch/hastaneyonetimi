#!/bin/sh
set -eu

APP_DIR=/opt/hastane/release
ENV_FILE=/opt/hastane/.env.server
MIN_FREE_KB=1572864
AVAILABLE_KB=$(df -Pk / | awk 'NR==2 {print $4}')
if [ "$AVAILABLE_KB" -lt "$MIN_FREE_KB" ]; then
  echo "Refusing deployment: need at least 1.5 GiB free reserve; found $((AVAILABLE_KB / 1024)) MiB. No images or containers changed."
  exit 1
fi

test -s "$ENV_FILE" || { echo 'Missing protected /opt/hastane/.env.server'; exit 1; }
(cd "$APP_DIR" && ./server/preflight.sh)
(cd "$APP_DIR" && docker compose --env-file "$ENV_FILE" -f docker-compose.server.yml config --quiet)
(cd "$APP_DIR" && sh server/backup-db.sh)
(cd "$APP_DIR" && docker compose --env-file "$ENV_FILE" -f docker-compose.server.yml run --rm --no-deps -v "$APP_DIR:/release:ro" -w /release hospital-db-init sh server/migrate.sh)
(cd "$APP_DIR" && docker compose --env-file "$ENV_FILE" -f docker-compose.server.yml up -d --build)
