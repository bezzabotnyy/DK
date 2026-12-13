FROM mcr.microsoft.com/playwright:v1.65.2-noble
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci --no-fund --no-audit
COPY frontend/ ./
COPY design/tokens.json /src/design/tokens.json
