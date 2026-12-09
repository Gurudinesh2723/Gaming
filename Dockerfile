# Alternative to the Node runtime: docker build -t proxplay . && docker run -p 8080:8080 -v proxplay-data:/var/data -e TOKEN_SECRET=$(openssl rand -hex 32) proxplay
FROM node:24-slim AS build
WORKDIR /app
COPY package.json .node-version ./
COPY backend/package.json backend/package-lock.json backend/
COPY frontend/package.json frontend/package-lock.json frontend/
RUN npm --prefix backend ci --include=dev && npm --prefix frontend ci --include=dev
COPY . .
RUN npm run build:prod && npm --prefix backend prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/backend/package.json backend/
COPY --from=build /app/backend/node_modules backend/node_modules
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /app/backend/db backend/db
COPY --from=build /app/backend/scripts/run-sample-agents.mjs backend/scripts/
COPY --from=build /app/backend/examples/agents/node_bot.mjs backend/examples/agents/
COPY --from=build /app/frontend/dist frontend/dist
RUN mkdir -p /var/data && chown node:node /var/data
USER node
VOLUME /var/data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "--disable-warning=ExperimentalWarning", "backend/dist/index.js"]
