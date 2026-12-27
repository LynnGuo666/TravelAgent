import type { Block, Point } from "@travel/domain"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { TravelPage } from "../src/index.js"

const pier: Point = { name: "武林门码头", lat: 30.27, lng: 120.16, coordinateSystem: "WGS-84" }
const west: Point = { name: "西湖", lat: 30.25, lng: 120.13 }

function render(...blocks: Block[]) {
  return renderToStaticMarkup(<TravelPage page={{ title: "杭州", blocks }} />)
}

it("没有行程地图也要标明坐标系未知的日程和酒店链接，已核实的坐标正常显示", () => {
  const html = render(
    { id: "day", type: "timeline", title: "沿湖", items: [{ title: "散步", point: west }, { title: "坐船", point: pier }] },
    { id: "stay", type: "choices", title: "住处", kind: "stay", selectedId: "lake",
      options: [{ id: "lake", title: "湖边", point: west }] },
  )
  expect(html.match(/ · 大致位置/g)).toHaveLength(2)
  expect(html.match(/坐标系未确认/g)).toHaveLength(2)
  expect(html).toContain("在 OpenStreetMap 查看武林门码头（新标签页）")
  expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(3)
  expect(html).not.toContain("在行程地图定位")
})
