#!/usr/bin/env bash
# 启动 4 个旅行数据 MCP 服务（本机直跑，非 Docker）
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN="$ROOT/.run"
mkdir -p "$RUN"
export TRAVEL_USAGE_FILE="${TRAVEL_USAGE_FILE:-$RUN/usage.json}"

# 版本与提交号注入给所有子服务，/health 和 initialize 都会带出来。
VERSION="$(node -p "require('$ROOT/package.json').version" 2>/dev/null || true)"
VERSION="${VERSION:-0.0.0-dev}"
REVISION="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || true)"
if [[ -n "$REVISION" && -n "$(git -C "$ROOT" status --porcelain 2>/dev/null)" ]]; then
  REVISION="${REVISION}-dirty"
fi
export TRAVEL_MCP_VERSION="$VERSION"
export TRAVEL_MCP_REVISION="$REVISION"

export OTA_BIN_DIR="${OTA_BIN_DIR:-$ROOT/node_modules/.bin}"
export TRAVEL_OTA_MCP_URL="${TRAVEL_OTA_MCP_URL:-http://127.0.0.1:4176/mcp}"
export TRAVEL_12306_MCP_URL="${TRAVEL_12306_MCP_URL:-http://127.0.0.1:4177/mcp}"
export TRAVEL_DIDA_MCP_URL="${TRAVEL_DIDA_MCP_URL:-http://127.0.0.1:4178/mcp}"
export TRAVEL_DATA_MCP_URL="${TRAVEL_DATA_MCP_URL:-http://127.0.0.1:4179/mcp}"

if [[ ! -x "$OTA_BIN_DIR/flyai" || ! -x "$OTA_BIN_DIR/tuniu" ]]; then
  echo "缺少 ota 依赖（$OTA_BIN_DIR 下没有 flyai/tuniu）" >&2
  echo "先在仓库根目录执行 pnpm install" >&2
  exit 1
fi
if [[ ! -x "$ROOT/node_modules/.bin/12306-mcp" ]]; then
  echo "缺少 rail 依赖（12306-mcp 未安装）" >&2
  echo "先在仓库根目录执行 pnpm install" >&2
  exit 1
fi

# 避免误连另一个项目已占用的端口，全部检查完再启动任何服务。
check_port() {
  local name=$1 port=$2
  local pidfile="$RUN/$name.pid"
  if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then return 0; fi
  if nc -z 127.0.0.1 "$port" 2>/dev/null; then
    echo "$port 已被其他服务占用，请释放端口，或改用 PORT 指定端口单独启动 gateway。" >&2
    exit 1
  fi
}
check_port ota 4176
check_port rail 4177
check_port dida 4178
check_port data 4179

start() {
  local name=$1
  shift
  local pidfile="$RUN/$name.pid"
  if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    echo "  $name 已在运行 (pid $(cat "$pidfile"))"
    return 0
  fi
  "$@" >"$RUN/$name.log" 2>&1 &
  echo $! >"$pidfile"
  echo "  $name 启动 (pid $(cat "$pidfile"))"
}

wait_http() {
  local url=$1
  for _ in $(seq 1 60); do
    curl -sf -m 1 "$url" >/dev/null 2>&1 && return 0
    sleep 0.25
  done
  return 1
}

wait_tcp() {
  local port=$1
  for _ in $(seq 1 60); do
    nc -z 127.0.0.1 "$port" >/dev/null 2>&1 && return 0
    sleep 0.25
  done
  return 1
}

echo "启动 travel-mcp v$VERSION${REVISION:+ (rev $REVISION)} ..."
# 独立子服务只接收启动和网络配置。供应商凭证由网关按次、按来源传入。
public_env=("PATH=$PATH" "HOME=$HOME" "LANG=${LANG:-}" "TMPDIR=${TMPDIR:-/tmp}"
  "TRAVEL_MCP_VERSION=$TRAVEL_MCP_VERSION" "TRAVEL_MCP_REVISION=$TRAVEL_MCP_REVISION")
for key in HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY http_proxy https_proxy all_proxy no_proxy TZ NODE_EXTRA_CA_CERTS; do
  if [[ -n "${!key:-}" ]]; then public_env+=("$key=${!key}"); fi
done
start ota  env -i "${public_env[@]}" OTA_BIN_DIR="$OTA_BIN_DIR" PORT=4176 node "$ROOT/deploy/ota-mcp/server.mjs"
start rail env -i "${public_env[@]}" "$ROOT/node_modules/.bin/12306-mcp" --host 127.0.0.1 --port 4177
start dida env -i "${public_env[@]}" PORT=4178 node "$ROOT/deploy/dida-mcp/server.mjs"

wait_http http://127.0.0.1:4176/health || { echo "ota-mcp 未就绪，看 .run/ota.log" >&2; exit 1; }
wait_http http://127.0.0.1:4178/health || { echo "dida-mcp 未就绪，看 .run/dida.log" >&2; exit 1; }
wait_tcp 4177 || { echo "rail-mcp 未就绪，看 .run/rail.log" >&2; exit 1; }

# 仅聚合服务读取 .env，无需向独立 CLI 和铁路子进程广播密钥。
start data env PORT=4179 node --env-file-if-exists="$ROOT/.env" "$ROOT/deploy/travel-data-mcp/server.mjs"
wait_http http://127.0.0.1:4179/health || { echo "travel-data-mcp 未就绪，看 .run/data.log" >&2; exit 1; }
# /health 是公开的存活检查，调试台 /api/health 开启鉴权后应返回 401。
case "$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4179/api/health)" in
  200|401) ;;
  *) echo "调试台 API 未就绪，看 .run/data.log" >&2; exit 1 ;;
esac

echo
echo "就绪，版本 v$VERSION${REVISION:+ (rev $REVISION)}："
echo "  ota   http://127.0.0.1:4176/mcp   (6 工具)"
echo "  rail  http://127.0.0.1:4177/mcp   (8 工具)"
echo "  dida  http://127.0.0.1:4178/mcp   (1 工具)"
echo "  data  http://127.0.0.1:4179/mcp   (10 工具) + / 调试台 ← Agent 连这个"
echo
echo "自检：npm run smoke    停止：./scripts/stop-all.sh"
