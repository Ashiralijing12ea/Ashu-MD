# Railway build error "failed to solve: secret Name not found" (apt libatomic1) comes from
# Railpack's auto-generated build. A plain Dockerfile skips Railpack completely.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false

# git: some npm deps are fetched from github, python3/ffmpeg: yt-dlp + media tools
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 python3-pip ffmpeg libatomic1 fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* \
 && pip3 install --no-cache-dir --break-system-packages -U "yt-dlp[default]" \
 && yt-dlp --version

WORKDIR /app
COPY . .
RUN npm install --omit=dev --no-audit --no-fund --legacy-peer-deps || npm install --omit=dev --no-audit --no-fund --legacy-peer-deps

# Baileys 7.3.0 pairing fixes (har start par bhi dobara check hote hain)
# STRICT: patch na lage to build yahin fail ho — kharab pairing wali
# deployment live jaane se behtar hai purani deployment chalti rahe.
RUN PATCH_STRICT=1 node scripts/patch-baileys.js

EXPOSE 8000
CMD ["node", "index.js"]
