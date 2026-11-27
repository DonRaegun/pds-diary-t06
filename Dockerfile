FROM node:26-slim
WORKDIR /app
COPY package.json ./
COPY db.js server.js ./
COPY public ./public
COPY contracts ./contracts
ENV NODE_ENV=production PORT=8080 DB_FILE=/data/pds.db
EXPOSE 8080
CMD ["node", "server.js"]
