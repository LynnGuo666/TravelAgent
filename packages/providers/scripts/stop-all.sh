#!/usr/bin/env bash
# 停止 start-all.sh 拉起的服务
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN="$ROOT/.run"

if [[ ! -d "$RUN" ]]; then
  echo "没有 .run 目录，服务可能没启动过"
  exit 0
fi

for pidfile in "$RUN"/*.pid; do
  [[ -e "$pidfile" ]] || continue
  name="$(basename "$pidfile" .pid)"
  pid="$(cat "$pidfile")"
  if kill -0 "$pid" 2>/dev/null; then
    # 先杀子进程组（12306-mcp 会起子进程）
    pkill -P "$pid" 2>/dev/null || true
    kill "$pid" 2>/dev/null || true
    echo "  停止 $name (pid $pid)"
  else
    echo "  $name 已停止"
  fi
  rm -f "$pidfile"
done

echo "完成"
