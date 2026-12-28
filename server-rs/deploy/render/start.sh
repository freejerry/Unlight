#!/bin/bash
# Start memcached, the 13 Rust services on the ports the new frontend's gateway relays, then the gateway on $PORT.
# Needs UNLIGHT_DB (database URL), ALLOWED_ORIGIN (page origins, space separated), and for login
# UNLIGHT_CONSTDATA_ENCRYPTKEY / UNLIGHT_IMAGEFILE_HASHKEY. Any process that exits stops the container,
# so the host restarts it.
set -u
: "${UNLIGHT_DB:?set UNLIGHT_DB}"
: "${ALLOWED_ORIGIN:?set ALLOWED_ORIGIN}"
export UNLIGHT_MEMCACHE=127.0.0.1:11211
BIND=127.0.0.1
export UNLIGHT_WEB_SESSION_ADDR=$BIND:12301

memcached -u nobody -l $BIND -p 11211 -U 0 -m 64 &
for i in $(seq 1 50); do (echo > /dev/tcp/$BIND/11211) 2>/dev/null && break; sleep 0.1; done

# The ports of tools/legacy-server/run.py (SERVICES, MATCH_SERVICES, RAID_SERVICES) that serve.py relays.
# All start at once, as the original's Daemons launchers return at once; each empties memcached when it
# starts, which can only cost a later cache miss.
pids=()
for spec in auth:12001 lobby:12002 data:12003 game:12004:1 quest:12005 global-chat:12020 \
            match:12016:1 chat:12010 watch:12080:1 raid:12050 raid-rank:12070 raid-chat:12090 raid-data:12100; do
  IFS=: read -r service port sid <<< "$spec"
  unlight-server --service "$service" -p "$port" --bind $BIND ${sid:+-i "$sid"} &
  pids+=("$service:$port:$!")
done
started=$(date +%s)
for entry in "${pids[@]}"; do
  IFS=: read -r service port pid <<< "$entry"
  until (echo > /dev/tcp/$BIND/$port) 2>/dev/null; do
    kill -0 "$pid" 2>/dev/null || { echo "start.sh: $service exited during start" >&2; exit 1; }
    sleep 0.2
  done
  echo "start.sh: $service listening on $port ($(( $(date +%s) - started )) s)"
done

# The admin console's API (admin-web/README.md), only when its settings are present. It listens on loopback;
# the gateway forwards /admin/api/ to it, and it refuses any call without ADMIN_TOKEN. It is not one of the
# game's processes: if it stops it is started again, and the game keeps running.
# The token between the gateway and the API: made here when not set, so no secret has to be stored
# anywhere (the gateway checks the Cloudflare Access login itself when ACCESS_TEAM_DOMAIN / ACCESS_AUD are set).
if [ -z "${ADMIN_TOKEN:-}" ] && [ -n "${ADMIN_USERS:-}" ]; then
  export ADMIN_TOKEN="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
fi
if [ -n "${ADMIN_TOKEN:-}" ] && [ -n "${ADMIN_USERS:-}" ]; then
  ( while true; do ADMIN_BIND=$BIND:12300 unlight-adminweb; echo "start.sh: adminweb exited, restarting" >&2; sleep 5; done ) &
else
  echo "start.sh: ADMIN_TOKEN / ADMIN_USERS not set, admin console API not started"
fi

origins=()
for origin in $ALLOWED_ORIGIN; do origins+=(--allow-origin "$origin"); done
cd /app/gateway
python3 -Bu admin_gateway.py --gateway-only --host 0.0.0.0 --port "$PORT" --server-offset 0 --backend-host $BIND \
  $GATEWAY_FLAGS "${origins[@]}" &

wait -n
echo "start.sh: a process exited; stopping" >&2
exit 1
