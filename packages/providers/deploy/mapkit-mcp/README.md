# mapkit-mcp

基于 macOS 系统 MapKit 的 MCP 服务（stdio）。**不需要 API Key、开发者账号或 entitlement。**

## 构建

```bash
./build.sh          # 输出 .build/mapkit-mcp
```

要求：macOS + Xcode Command Line Tools（`swiftc`）。

## 工具

| 工具 | 说明 |
|---|---|
| `mapkit_search_places` | POI 搜索：名称、地址、经纬度、电话、分类、时区 |
| `mapkit_geocode` | 地址 → 经纬度 |
| `mapkit_reverse_geocode` | 经纬度 → 地址（国家/省/市/区/街道/门牌） |
| `mapkit_directions` | 两点路线：距离、耗时、分段指令，支持返回折线坐标 |

## 实测能力边界

在 macOS 27 + 中国区网络实测：

| 能力 | 结果 |
|---|---|
| 中国区 POI 搜索（深圳/上海/北京/成都） | ✅ |
| 驾车 / 步行路线 | ✅ 含分段导航指令 |
| 逆地理 / 正向地理 | ✅ 精确到门牌 |
| **公交地铁（transit）** | ❌ `MKErrorDomain 5`，多个城市/距离/发车时间均无数据 |
| Look Around 街景 | ❌ 中国大陆无覆盖 |
| 境外（东京/纽约/伦敦） | ❌ `MKErrorDomain 2/4`，当前网络下服务不可达 |
| 评分 / 评论 / 营业时间 / 门票价 | ❌ MapKit 没有这些字段 |

所以它的定位是「地图与路线」，不能替代高德的地面交通，也不能替代 OTA 的报价。

## 坐标系（重要）

**中国大陆返回的坐标是 GCJ-02，和高德同源。** 实测：把 MapKit 返回的酒店坐标直接喂给高德 `regeo`，指向同一栋楼。

反过来，把 WGS-84 坐标喂给 Apple Maps 显示，实测会偏约 500 米（红点落到隔壁街区）。
所以在这个项目里，**不要对 MapKit / 高德的坐标做 `gcj_to_wgs` 转换**，直接用原值画在 Apple Maps 上。

境外坐标是 WGS-84，工具返回里的 `coordinateSystem` 字段会标注当前是哪种。

## 客户端配置

```json
{
  "mcp": {
    "mapkit": {
      "type": "local",
      "command": ["/path/to/TravelAgent/packages/providers/deploy/mapkit-mcp/.build/mapkit-mcp"],
      "enabled": true,
      "timeout": 120000
    }
  }
}
```
