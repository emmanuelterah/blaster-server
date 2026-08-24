# Blaster game backend — Fastify + PostgreSQL
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=development
COPY package.json package-lock.json ./
# full install (not --omit=dev): the app loads pino-pretty outside production
RUN npm ci
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
EXPOSE 4000
# apply migrations, then start the server
CMD ["sh", "-c", "node dist/migrate.js && node dist/server.js"]
