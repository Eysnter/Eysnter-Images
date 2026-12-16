FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY database/ ./database/
COPY functions/ ./functions/
COPY deploy/server/ ./deploy/server/
COPY frontend-dist/ ./frontend-dist/
COPY LICENSE ./
ENV HOST=0.0.0.0
EXPOSE 8080
CMD ["npm", "start"]
