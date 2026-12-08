ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE}

WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 VALUATION_DATA_DIR=/var/lib/etf-radar
RUN mkdir -p /var/lib/etf-radar && chown node:node /var/lib/etf-radar
COPY --chown=node:node public ./public
COPY --chown=node:node server ./server
COPY --chown=node:node server.mjs ./server.mjs
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.mjs"]
