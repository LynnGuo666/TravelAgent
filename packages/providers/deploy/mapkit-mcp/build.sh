#!/usr/bin/env bash
# 编译 MapKit MCP（输出到 .build/mapkit-mcp）
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$DIR/.build"

swiftc -O \
  -target arm64-apple-macos13.0 \
  -framework MapKit \
  -framework CoreLocation \
  "$DIR/main.swift" \
  -o "$DIR/.build/mapkit-mcp"

echo "已编译：$DIR/.build/mapkit-mcp"
