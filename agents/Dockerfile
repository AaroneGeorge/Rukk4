# Build context: a directory holding sdk/ and agents/ (see deploy.sh).
FROM oven/bun:1.4.3-slim
WORKDIR /app
COPY sdk/package.json sdk/bun.lock sdk/
RUN cd sdk && bun install --production
COPY agents/package.json agents/bun.lock agents/
RUN cd agents && bun install --production
COPY sdk/src sdk/src
COPY agents/src agents/src
ENV NODE_ENV=production PORT=5000 DATA_DIR=/app/data
RUN mkdir -p /app/data && chown bun:bun /app/data
USER bun
EXPOSE 5000
CMD ["bun", "agents/src/main.ts"]
