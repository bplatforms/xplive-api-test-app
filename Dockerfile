# Serves the run as a web page on port 4000. Publish it on this machine only:
#   docker build -t xp-prediction-api-test-app .
#   docker run --rm --env-file .env -p 127.0.0.1:4000:4000 xp-prediction-api-test-app
# then open http://localhost:4000. To run in the terminal instead, with its pauses on stdin:
#   docker run --rm -it --env-file .env xp-prediction-api-test-app bun run src/main.ts
FROM oven/bun:1.4.4-alpine

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY tsconfig.json ./
COPY src ./src

USER bun
ENV HOST=0.0.0.0 PORT=4000
EXPOSE 4000
CMD ["bun", "run", "src/server.ts"]
