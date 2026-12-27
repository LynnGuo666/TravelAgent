import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { RouteMap } from "../src/route-map.js"

it("没有底图时仍列出重叠地点、站序和坐标不确定性提示", () => {
  const points = Array.from({ length: 11 }, (_, i) => ({
    name: "测试地点" + (i + 1), lat: 30, lng: 120,
  }))
  const html = renderToStaticMarkup(<RouteMap points={points} label="行程" />)
  expect(html).toContain('data-dense="true"')
  expect(html).toContain("全部 11 个地点")
  expect(html).toContain("位置可能有偏差")
  expect(html.match(/\d+ · 测试地点\d+/g)).toEqual(points.map((p, i) => (i + 1) + " · " + p.name))
  expect(html).not.toContain("tile.openstreetmap.org")
})

it("少量已知坐标的地点保持小地图和逐站选择入口", () => {
  const html = renderToStaticMarkup(<RouteMap label="日程" points={[
    { name: "南门", lng: 120, lat: 30, coordinateSystem: "GCJ-02" },
    { name: "北门", lng: 120, lat: 31, coordinateSystem: "WGS-84" },
  ]} />)
  expect(html).toContain('data-dense="false"')
  expect(html).toContain("全部 2 个地点")
  expect(html).toContain("查看行程地点")
  expect(html).not.toContain("缺少坐标系标注")
})
