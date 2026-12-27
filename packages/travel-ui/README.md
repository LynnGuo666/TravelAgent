# @travel/travel-ui

旅笺的行程渲染包。工作台负责标题、摘要、对话和版本切换，组件负责提示与内容。组件只接收通过 `@travel/domain` 校验的 `Page`，不依赖应用路由和 API 地址。

宿主使用 React 19、HeroUI v2 的 `HeroUIProvider` 和 Tailwind 4。将包内组件和用到的 HeroUI 样式加入扫描路径，参考工作台的 [hero.css](../../apps/web/src/hero.css) 与 [默认插件](../../apps/web/src/hero.ts)。在根元素设置 `light` 或 `dark` 类，确保通过 Portal 显示的排序菜单与行程同步切换。宿主负责存储偏好和监听系统变化。

```tsx
import { TravelPage } from "@travel/travel-ui"
import "@travel/travel-ui/styles.css"

<TravelPage page={trip.page} onAction={handleAction} disabled={isSaving} />
```

- `onAction` 传出 `select`、`check` 操作。父组件保存变更后重新传入页面。省略回调可只读预览，`disabled` 可在请求期间锁定选择与复选框。
- 各区段有 `data-travel-block` 属性，值为对应的块 ID，便于目录定位。ID 来源于用户或模型，构造 CSS 选择器时需使用 `CSS.escape`。
- 日程项用 `choiceId` 关联交通或住宿备选组。组件根据 `resolveTimeline(page, block)` 更新所选班次、时间和住处，若与相邻安排发生时间冲突，在所选班次与日程两处提示并提供页内跳转。
- 费用使用 `calculateBudget(page)` 按币种和价格状态分别统计。出发、到达时间保留供应商提供的当地时间。带时区的查询时间按北京时间展示。
- 交通卡仅根据 `transportMode` 与 `durationMinutes` 显示交通方式和耗时。可比较时可按票价、出发时间、到达时间、耗时或方式排序。排序和展开不发送保存请求，不改变已选项或预算，历史版本也可排序。
- `RouteMap` 可独立渲染。地图进入可视区后加载 Leaflet 和 [OpenStreetMap 底图](https://operations.osmfoundation.org/policies/tiles/)。瓦片请求只发送站点来源，不发送分享路径及令牌。部署时允许 `img-src https://tile.openstreetmap.org`。加载失败时仍能查看地点和访问顺序。虚线连接坐标点，不代表实际道路。
- 全览按画面间距合并重叠标记，标记上的「处」表示组内地点总数。点击或按 Enter、空格放大，仍重叠时在地图下方逐个选择，也可随时从下拉列表按访问顺序查看。合并仅影响显示，保留原始坐标与连线。高德 GCJ-02 坐标经转换后叠加到底图。坐标系未知时按 WGS-84 显示并提示可能的偏差。
- 在仓库根目录执行 `pnpm --filter @travel/travel-ui typecheck` 和 `pnpm --filter @travel/travel-ui test` 可检查组件。测试使用模拟报价和服务端渲染，均不启动浏览器。
