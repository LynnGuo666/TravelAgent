# 可选调试台由宿主机构建，网关部署本身无需安装前端依赖。
FROM node:22-bookworm-slim AS console
WORKDIR /app
COPY console/ ./console/
RUN mkdir -p console/dist

FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json ./package.json
# 整个 server/ 一起拷，避免新增文件时漏掉 COPY 白名单（本地测试全绿、容器启动即崩）。
# 根 .dockerignore 已经把 node_modules / .env / .run 排除掉了。
COPY server ./server
COPY --from=console /app/console/dist ./console/dist
COPY config.yml ./config.yml
COPY deploy/travel-data-mcp/server.mjs ./deploy/travel-data-mcp/server.mjs
ENV PORT=4179
USER node
EXPOSE 4179
CMD ["node", "deploy/travel-data-mcp/server.mjs"]
