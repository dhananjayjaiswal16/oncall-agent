FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/demo-shop/package.json apps/demo-shop/
COPY apps/agent/package.json apps/agent/
RUN npm ci
COPY apps apps
RUN npm run build -w @oncall/demo-shop && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/demo-shop/package.json apps/demo-shop/
COPY --from=build /app/apps/demo-shop/dist apps/demo-shop/dist
RUN mkdir -p /var/log/shop && chown node:node /var/log/shop
USER node
CMD ["node", "apps/demo-shop/dist/main.js"]
