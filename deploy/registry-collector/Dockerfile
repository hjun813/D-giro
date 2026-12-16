# Chrome's Linux package below is amd64. Build on that architecture explicitly.
FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    TZ=Asia/Seoul
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends coreutils util-linux tzdata ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# playwright currently lives in devDependencies (used by the collector at runtime).
RUN npm ci --include=dev --no-audit --no-fund \
    && ./node_modules/.bin/playwright install --with-deps chrome \
    && rm -rf /var/lib/apt/lists/* /root/.npm
COPY --chown=node:node scripts/ ./scripts/
COPY --chown=node:node src/lib/ ./src/lib/
RUN test -s scripts/registry-iros-authorized.ts
USER node
ENTRYPOINT ["/bin/bash","/app/scripts/registry-scheduled-runner.sh"]
