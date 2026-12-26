FROM node:22-alpine

LABEL org.opencontainers.image.title="us-public-data-alerts-starter" \
      org.opencontainers.image.description="Local MCP server (stdio) with 5 read-only tools for keyless U.S. public data APIs" \
      org.opencontainers.image.source="https://github.com/woozi3747-ctrl/us-public-data-alerts-starter" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

# mcp/server.mjs imports ../node/alerts.mjs, so both files are needed.
COPY node/alerts.mjs ./node/alerts.mjs
COPY mcp/server.mjs ./mcp/server.mjs

ENTRYPOINT ["node", "mcp/server.mjs"]
