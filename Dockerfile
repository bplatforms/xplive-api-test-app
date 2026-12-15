# The run is interactive in two places (pasting an OAuth code, waiting while staff stop the app),
# so start it with a terminal attached:
#   docker build -t xp-prediction-api-test-app .
#   docker run --rm -it --env-file .env xp-prediction-api-test-app
FROM oven/bun:1.4.4-alpine

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY tsconfig.json ./
COPY src ./src

USER bun
CMD ["bun", "run", "src/main.ts"]
