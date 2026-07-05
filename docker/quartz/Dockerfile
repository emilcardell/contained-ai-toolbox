FROM node:22-alpine
RUN apk add --no-cache git python3 make g++ coreutils
WORKDIR /app
# Clone Quartz v4 (latest HEAD — pin to a commit for reproducible builds)
RUN git clone --depth 1 https://github.com/jackyzha0/quartz.git .
RUN npm ci

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# Content is volume-mounted at /app/content by the orchestrator
VOLUME /app/content
EXPOSE 8080
ENTRYPOINT ["/entrypoint.sh"]
