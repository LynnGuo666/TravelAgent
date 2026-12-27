# 酒店与地点的坐标依据及酒店报价核对

## 道旅 RollingGo

[官方工具规范](https://docs.rollinggo.store/zh/guides/tools) 在 `searchHotels` 输出的 `hotelInformationList[]` 字段表中将 `latitude`、`longitude` 标为 WGS-84。适配器据此为有效酒店坐标对标记 `WGS-84`。如果上游单条记录或整批响应明确返回其他 `coordinateSystem`，优先读单条记录，不能识别的标记保留为未确认。酒店缺失任一坐标时保留名称、地址与报价，两轴均置为 `null`，避免把不完整的位置带入地图。

同一份规范将 `price.lowestPrice` 描述为每晚参考价。适配器将它作为 `nightlyPrice` 返回，另行核对 `price.message` 的晚数、整段金额和币种。如果说明中还有每晚金额，也必须能与相应字段对上。多晚住宿只采用明确列出的总价，按分核对四舍五入误差。出现多个总价、起价、不同币种、金额冲突或未识别的文案时，多晚总价留空。单晚住宿在服务端明确返回有价、提供币种和有效间夜价且说明为空或仅表示查价成功时，按一晚计算。预订前仍需在供应商处复核。

## 飞猪 FlyAI

[官方 search-poi 参考](https://github.com/alibaba-flyai/flyai-skill/blob/main/skills/flyai/references/search-poi.md) 的输出示例包含地点名称与地址，未约定经纬度使用的坐标系。返回有效经纬度时，依次查看地点、`data` 和响应顶层的 `coordinateSystem`。只有明确的 WGS-84、GCJ-02 或其无连字符写法才会标记。其余地点保留未确认的标注状态并向调用方发出提示。需要精确定位或计算路线时，先用相同的地图来源重新核对位置。

## 无效位置

两种适配器共用坐标对校验。接受数值和十进制数字字符串，纬度限定在 ±90° 内，经度限定在 ±180° 内。拒绝空值、空白、布尔、数组、非有限数和越界，保留有效的零度经纬线。飞猪的 `places` 只列可定位候选，有名称但坐标不可用的项目计入提示。缺少整个 `itemList` 时报告上游结构异常，避免误判为没有匹配地点。

这些规则适用于新查询。历史版本中的未知坐标系不会被改写。可在仓库根目录运行离线检查。

```sh
node --test packages/providers/test/poi-coordinates.test.mjs packages/providers/test/dida-price.test.mjs
```
