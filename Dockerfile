FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/demo-shop/package.json apps/demo-shop/
COPY apps/eval/package.json apps/eval/
COPY apps/agent/package.json apps/agent/
COPY apps/server/package.json apps/server/
RUN npm ci
COPY apps apps
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine AS base
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules

# The incident API and the agent worker.
FROM base AS server
COPY --from=build /app/apps/agent/package.json apps/agent/
COPY --from=build /app/apps/agent/dist apps/agent/dist
COPY --from=build /app/apps/server/package.json apps/server/
COPY --from=build /app/apps/server/dist apps/server/dist
COPY runbooks runbooks
RUN mkdir -p .data/usage && chown -R node:node .data
USER node
CMD ["node", "apps/server/dist/api.js"]

FROM base AS shop
COPY --from=build /app/apps/demo-shop/package.json apps/demo-shop/
COPY --from=build /app/apps/demo-shop/dist apps/demo-shop/dist
RUN mkdir -p /var/log/shop && chown node:node /var/log/shop
USER node
CMD ["node", "apps/demo-shop/dist/main.js"]
