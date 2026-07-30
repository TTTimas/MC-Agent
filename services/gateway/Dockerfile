FROM node:22.12.0-bookworm-slim@sha256:35531c52ce27b6575d69755c73e65d4468dba93a25644eed56dc12879cae9213 AS build

WORKDIR /workspace
COPY package.json package-lock.json ./
COPY services/gateway/package.json services/gateway/package.json
COPY apps/console/package.json apps/console/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm ci --ignore-scripts
COPY services/gateway services/gateway
RUN npm run build --workspace=@mc-agent/gateway

FROM node:22.12.0-bookworm-slim@sha256:35531c52ce27b6575d69755c73e65d4468dba93a25644eed56dc12879cae9213 AS production-deps

WORKDIR /runtime
COPY package.json package-lock.json ./
COPY services/gateway/package.json services/gateway/package.json
COPY apps/console/package.json apps/console/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm ci --ignore-scripts --omit=dev --workspace=@mc-agent/gateway

FROM node:22.12.0-bookworm-slim@sha256:35531c52ce27b6575d69755c73e65d4468dba93a25644eed56dc12879cae9213

ENV NODE_ENV=production
WORKDIR /workspace
RUN groupadd --gid 10001 mcagent && useradd --uid 10001 --gid 10001 --no-create-home mcagent
COPY --from=production-deps --chown=10001:10001 /runtime/node_modules ./node_modules
COPY --from=build --chown=10001:10001 /workspace/services/gateway/package.json ./services/gateway/package.json
COPY --from=build --chown=10001:10001 /workspace/services/gateway/dist ./services/gateway/dist
COPY --chown=10001:10001 infra/paper/fixed-world/scenario.v1.json /opt/mc-agent/fixed-world/scenario.v1.json
USER 10001:10001
EXPOSE 3000
CMD ["node", "services/gateway/dist/server.js"]
