# Сборка из корня репозитория: tailwind и статусы берут значения из design/tokens.json
FROM node:22-alpine AS build
WORKDIR /src
COPY design/tokens.json design/tokens.json
COPY frontend/package.json frontend/package-lock.json frontend/
WORKDIR /src/frontend
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM nginx:1.27-alpine
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/frontend/dist /usr/share/nginx/html
EXPOSE 80
