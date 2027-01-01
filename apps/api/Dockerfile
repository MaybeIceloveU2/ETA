# ---- build stage ----
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
RUN npm ci
COPY apps/api apps/api
RUN npm run build -w apps/api

# ---- tools stage: loads data with the scripts (dev dependencies + the sample GTFS feed) ----
# docker compose -f docker-compose.prod.yml run --rm tools npm run gtfs:import
FROM build AS tools
COPY data/gtfs-sample /repo/data/gtfs-sample
WORKDIR /repo/apps/api

# ---- runtime stage: production dependencies only ----
FROM node:22-alpine
WORKDIR /repo
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY apps/api/drizzle apps/api/drizzle
WORKDIR /repo/apps/api
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
