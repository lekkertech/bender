FROM node:lts AS build
ARG UPDATE_DEPS=false
WORKDIR /app
COPY package.json package-lock.json ./
RUN if [ "$UPDATE_DEPS" = true ]; then npm update; else npm ci; fi
COPY tsconfig.json ./
COPY src src
RUN npm run build

FROM build AS test
COPY vitest.config.ts eslint.config.js ./
COPY tests tests
COPY data data
RUN npm run typecheck && npm test

FROM node:lts-slim AS release
ENV NODE_ENV=production TZ=Africa/Johannesburg LANG=C.UTF-8
RUN apt-get update \
 && apt-get upgrade -y \
 && apt-get install -y --no-install-recommends tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && ln -sf "/usr/share/zoneinfo/$TZ" /etc/localtime && echo "$TZ" > /etc/timezone
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist dist
COPY data data
RUN chown -R node:node /app/data
USER node
STOPSIGNAL SIGINT
CMD ["node", "dist/index.js"]
