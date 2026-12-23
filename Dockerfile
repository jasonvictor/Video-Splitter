FROM node:20-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json server.js ./
COPY public ./public

RUN mkdir -p /tmp/video-splitter && chown -R node:node /app /tmp/video-splitter

USER node

ENV NODE_ENV=production
ENV CLOUD_MODE=1
ENV HOST=0.0.0.0
ENV PORT=8080

EXPOSE 8080

CMD ["node", "server.js"]
