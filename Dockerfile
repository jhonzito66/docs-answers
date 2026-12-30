# Alone, so that only another model version downloads it again.
FROM node:26-slim AS model
WORKDIR /app/server
COPY server/src/model-files.ts src/
RUN node src/model-files.ts

FROM node:26-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace web
COPY web web
# shortcut: there is no page before T12, remove the condition then.
RUN if [ -f web/index.html ]; then npm run build; else mkdir web/dist; fi

FROM node:26-slim AS packages
# On x64, its install script would download files for a graphics card.
ENV ONNXRUNTIME_NODE_INSTALL=skip
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace server --omit=dev
# The model runtime comes with files for every system. Keep only those of this one.
RUN find node_modules/onnxruntime-node/bin -mindepth 3 -maxdepth 3 ! -path "*/linux/$(node -p process.arch)" -exec rm -r {} +

FROM node:26-slim
# The last two stop requests to the internet: usage data of the model runtime, and the search of npm for its own updates.
ENV NODE_ENV=production ORT_DISABLE_TELEMETRY=1 NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app
COPY --from=model /app/server/models server/models
COPY --from=packages /app/node_modules node_modules
COPY package.json ./
COPY server/package.json server/
COPY server/db server/db
COPY corpus corpus
# "npm run eval" saves its result here.
COPY --chown=node evaluation evaluation
COPY --from=web /app/web/dist web/dist
COPY server/src server/src
USER node
CMD ["node", "server/src/main.ts"]
