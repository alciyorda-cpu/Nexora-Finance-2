# Ruta alternativa de despliegue: imagen Docker (Seenode también acepta
# desplegar una imagen de Docker Hub / GHCR / GitLab).
# La ruta recomendada es GitHub -> Web Service (ver DEPLOY.md).
FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY . .
ENV NODE_ENV=production
EXPOSE 80
CMD ["node", "server.js"]
