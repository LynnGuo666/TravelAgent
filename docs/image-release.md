# 旅笺镜像发布

推送到 `main` 或在 Actions 手动运行 [build-and-push-image](../.github/workflows/docker.yml)，会用 pnpm 逐包执行类型检查、测试和构建，然后生成 `linux/amd64` 镜像，并在隔离容器中检查首页与 `/healthz`。仅 `main` 用临时 `GITHUB_TOKEN` 发布到 `ghcr.io/<小写所有者>/<小写仓库>`，标签为 `sha-<完整提交 SHA>` 和 `latest`。其他分支手动运行只生成下载包。

## 腾讯云更新

按[运行手册](operations.md#分离-worker-与部署)准备 Compose 与数据库。服务器的 `.env` 中将 `TRAVEL_IMAGE` 固定到目标提交，例如 `ghcr.io/lynnguo666/travelagent:sha-<40 位 SHA>`。从 Compose 目录执行以下命令。

```sh
docker compose pull worker
docker compose up -d --no-build --pull never --wait api worker
curl -fsS http://127.0.0.1:4180/healthz
```

若已启用飞书，用相同版本和原有环境文件执行 `docker compose --profile feishu up -d --no-build --pull never --wait bot`。回滚时改回上次的提交标签并重复更新。

## 服务器无需登录 GHCR 的方式

公开仓库的镜像包也可能是私有的。可在有权限的本机下载对应 `main` 运行的产物 `travel-agent-linux-amd64`（保留 1 天），校验后经 SSH 直接导入服务器，替代上面的 `docker compose pull worker`。在仓库目录设置 `RUN_ID` 为 Actions 运行编号，`SERVER` 为服务器 SSH 别名。

```sh
gh run download "$RUN_ID" --name travel-agent-linux-amd64 &&
shasum -a 256 -c travel-agent-linux-amd64.tar.gz.sha256 &&
  ssh "$SERVER" 'docker load' < travel-agent-linux-amd64.tar.gz
```

确认导入的标签与 `TRAVEL_IMAGE` 一致，再执行上述启动和健康检查命令。
