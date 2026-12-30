FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi \
    && npm cache clean --force
COPY --chown=node:node src ./src
RUN mkdir -p /app/data/records && chown -R node:node /app/data
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
