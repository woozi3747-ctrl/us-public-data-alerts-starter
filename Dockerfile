FROM node:22-alpine

LABEL org.opencontainers.image.title="us-public-data-alerts-starter" \
      org.opencontainers.image.description="MCP server with 6 read-only tools for keyless U.S. public data APIs" \
      org.opencontainers.image.source="https://github.com/woozi3747-ctrl/us-public-data-alerts-starter" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

# The .mjs and .js files are ES modules; package.json says so for Node.
COPY package.json ./package.json
COPY mcp ./mcp

ENV HOST=0.0.0.0
# "docker run -i" gives stdio. A host that sets PORT gets HTTP at /mcp.
EXPOSE 8080
USER node

ENTRYPOINT ["node", "mcp/server.mjs"]
