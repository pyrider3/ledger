FROM node:22-alpine
WORKDIR /app
COPY . .
ENV PORT=3100 LEDGER_DB=/app/data/ledger.db
VOLUME /app/data
EXPOSE 3100
CMD ["node", "--no-warnings", "server.js"]
