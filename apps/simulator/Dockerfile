FROM node:22-alpine
WORKDIR /repo
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/simulator/package.json apps/simulator/
# tsx runs the TypeScript directly, so only runtime dependencies are needed
RUN npm ci --omit=dev && npm cache clean --force
COPY apps/simulator/src apps/simulator/src
WORKDIR /repo/apps/simulator
USER node
CMD ["npx", "tsx", "src/main.ts"]
