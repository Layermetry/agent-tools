# The container that runs the hosted Layermetry MCP server at https://mcp.layermetry.com/mcp.
#
# Build it from the repository root (the build needs the whole workspace):
#   docker build -f deploy/Dockerfile -t layermetry-mcp .
# Run it on this computer:
#   docker run --rm -p 8080:8080 layermetry-mcp
#   then connect an MCP client to http://localhost:8080/mcp
#
# Three stages, so the image that runs holds only what it needs: the compiled server,
# its production packages and the SDK type files. No compiler, no tests, no docs copy.

# Node 22 is the current long-term-support line. The same tag in every stage.
ARG NODE_IMAGE=node:22-alpine

# ---------------------------------------------------------------------------
# 1. Compile the server, and download the SDK type files from npm.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/mcp/package.json packages/mcp/
# `npm ci` installs exactly what package-lock.json names. `--ignore-scripts` keeps any
# package from running code during the build.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY packages/mcp/tsconfig.json packages/mcp/tsconfig.build.json packages/mcp/
COPY packages/mcp/src packages/mcp/src
COPY packages/mcp/scripts packages/mcp/scripts
RUN npm run build --workspace @layermetry/mcp
# The published types of @layermetry/media-editor, image-editor, video-editor,
# print-export and localisation, at their npm "latest" version on the day of the build.
# They live only inside this image (get_types reads them). Each deploy builds a new
# image, so each deploy carries the newest published types.
RUN node packages/mcp/scripts/fetch-sdk-types.mjs /app/sdk-types.json

# ---------------------------------------------------------------------------
# 2. Production packages only.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/mcp/package.json packages/mcp/
# Afterwards: the workspace link points at a folder the final image does not have, and
# npm leaves empty scope folders behind for the development packages it skipped.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
  && rm -f node_modules/@layermetry/mcp \
  && find node_modules -mindepth 1 -maxdepth 1 -type d -empty -delete

# ---------------------------------------------------------------------------
# 3. The image that runs.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=8080 \
    # On Cloud Run the client's address is the last X-Forwarded-For entry (service.ts).
    TRUST_FORWARDED_FOR=1 \
    LAYERMETRY_TYPES_FILE=/app/generated/sdk-types.json
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/packages/mcp/package.json ./package.json
COPY --from=build /app/packages/mcp/dist ./dist
COPY --from=build /app/sdk-types.json ./generated/sdk-types.json
# The node image ships an unprivileged user called "node". The server needs no more.
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
