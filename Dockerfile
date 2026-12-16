FROM node:24-alpine AS manifests
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/demo-shop/package.json apps/demo-shop/
COPY apps/eval/package.json apps/eval/
COPY apps/agent/package.json apps/agent/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

FROM manifests AS build
RUN npm ci
COPY apps apps
RUN npm run build

# What the server and the shop need at run time, without the web app's packages.
FROM manifests AS dependencies
RUN npm ci --omit=dev --workspace=@oncall/agent --workspace=@oncall/server \
  --workspace=@oncall/demo-shop

FROM node:24-alpine AS base
WORKDIR /app
ENV NODE_ENV=production
COPY --from=dependencies /app/package.json ./
COPY --from=dependencies /app/node_modules node_modules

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

# Next.js bundles the packages it uses, so this starts from a clean image.
FROM node:24-alpine AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 NEXT_MANUAL_SIG_HANDLE=1
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static apps/web/.next/static
USER node
CMD ["node", "apps/web/server.js"]
