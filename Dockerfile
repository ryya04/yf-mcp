FROM node:25-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY bin ./bin
COPY lib ./lib
USER node
ENV PORT=3000
ENV HOST=0.0.0.0
EXPOSE 3000
CMD ["node", "bin/yf-mcp.js", "--http"]
