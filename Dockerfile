# syntax=docker/dockerfile:1
FROM node:24-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
ARG VITE_FIREBASE_WEB_API_KEY
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080
ENV DISABLE_HMR=true

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json
COPY --from=builder /app/metadata.json ./metadata.json
COPY --from=builder /app/scripts/pos-adc-read-probe.mjs ./scripts/pos-adc-read-probe.mjs

EXPOSE 8080

USER node
CMD ["node", "dist/server.mjs"]
