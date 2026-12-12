# Rust backend (13 services) + memcached + the WebSocket gateway of the new frontend, in one container for a
# Render Web Service. Build context: server-rs/ (Render: dockerContext ./server-rs,
# dockerfilePath ./server-rs/deploy/render/Dockerfile). See README.md next to this file.
FROM rust:1-bookworm AS build
WORKDIR /src
COPY . .
RUN cargo build --release --locked --bin unlight-server --bin unlight-admin --bin unlight-adminweb

FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends memcached curl ca-certificates sqlite3 nkf \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir "aiohttp>=3.9,<4" "yarl>=1.9,<2" "pyjwt[crypto]>=2.8,<3"
# The gateway (serve.py --gateway-only) lives on the frontend branch: take it at a pinned commit and check it.
ARG GATEWAY_REV=712aba405cf4e99ab77d858fd9e294267be890b6
WORKDIR /app/gateway
RUN base=https://raw.githubusercontent.com/freejerry/Unlight/$GATEWAY_REV/tools/legacy-web \
    && curl -fsSL -o serve.py $base/serve.py \
    && curl -fsSL -o source_stage_art.py $base/source_stage_art.py \
    && echo "517e3e60513c59e0127980d1330dfb2ee265299d12c9b4bcb9b931d0eaf0fa93  serve.py" | sha256sum -c - \
    && echo "49e954604e5a8dcab5b839051ae25102857bcd2fcb91f5dc74f3c69d7a4263ad  source_stage_art.py" | sha256sum -c -
COPY --from=build /src/target/release/unlight-server /src/target/release/unlight-admin /src/target/release/unlight-adminweb /usr/local/bin/
COPY deploy/render/admin_gateway.py /app/gateway/admin_gateway.py
COPY deploy/render/start.sh /app/start.sh
ENV PORT=10000 GATEWAY_FLAGS="--match-channel --raid" RUST_LOG=info TOKIO_WORKER_THREADS=2
CMD ["bash", "/app/start.sh"]
