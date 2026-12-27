import { validatePage, type Block, type Point } from "@travel/domain"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { TravelPage } from "../src/index.js"
import { reveal } from "../src/location.js"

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

it("跨多张地图只定位名称、坐标和坐标系均相同的可显示点，忽略备注差异", () => {
  const polar = { ...pier, lat: 88 }
  const html = render(
    { id: "day", type: "timeline", title: "沿湖", items: [
      { title: "坐船", point: pier }, { title: "散步", point: west },
      { title: "同名异地", point: { ...pier, lng: 120.17 } },
      { title: "不同坐标系", point: { ...pier, coordinateSystem: "GCJ-02" } },
      { title: "同坐标异名", point: { ...pier, name: "公交站" } },
      { title: "超出范围", point: polar },
    ] },
    { id: "first", type: "map", title: "区域", points: [{ ...pier, lat: 30.33 }, west] },
    { id: "模型给出的 ID", type: "map", title: "码头", points: [polar, { ...pier, note: "南门" }, west] },
  )
  const ids = [...html.matchAll(/<figure id="([^"]+)"/g)].map(match => match[1])
  expect(ids).toHaveLength(2)
  expect(ids).not.toContain("模型给出的 ID")
  expect(html.match(/class="tj-locate"/g)).toHaveLength(2)
  expect(html).toContain(`aria-label="在行程地图定位武林门码头" aria-controls="${ids[1]}"`)
  expect(html).toContain(`aria-label="在行程地图定位西湖" aria-controls="${ids[0]}"`)
  expect(html).toContain("https://www.openstreetmap.org/?mlat=30.27&amp;mlon=120.16")
})

it("同页预览多个行程时地图和定位按钮各自独立", () => {
  const page = validatePage({ title: "杭州", blocks: [
    { type: "timeline", id: "day", title: "出游", items: [{ title: "坐船", point: pier }] },
    { type: "map", id: "map", title: "地图", points: [pier] },
  ] })
  const html = renderToStaticMarkup(<><TravelPage page={page} /><TravelPage page={page} /></>)
  const ids = [...html.matchAll(/<figure id="([^"]+)"/g)].map(match => match[1])
  expect(new Set(ids).size).toBe(2)
  expect([...html.matchAll(/aria-controls="([^"]+)"/g)].map(match => match[1])).toEqual(ids)
})

it("酒店和关联日程同步切换定位目标，改选无坐标住宿时不再指向旧位置", () => {
  const a = { ...pier, name: "码头酒店" }
  const b = { ...west, name: "湖畔酒店" }
  const initial = validatePage({ title: "住宿", blocks: [
    { type: "choices", id: "stay", title: "住宿", kind: "stay", selectedId: "a",
      options: [{ id: "a", title: a.name, point: a }, { id: "b", title: b.name, point: b }, { id: "c", title: "客栈" }] },
    { type: "timeline", id: "day", title: "抵达", items: [{ title: "入住", choiceId: "stay" }] },
    { type: "map", id: "map", title: "地图", points: [a] },
  ] })
  const select = (selectedId: string) => validatePage({
    ...initial, blocks: initial.blocks.map(block => block.type === "choices" ? { ...block, selectedId } : block),
  })
  const original = render(...initial.blocks)
  expect(original.match(/在行程地图定位码头酒店/g)).toHaveLength(2)
  const changed = render(...select("b").blocks)
  expect(changed).not.toContain("在行程地图定位码头酒店")
  expect(changed.match(/在行程地图定位湖畔酒店/g)).toHaveLength(2)
  expect(changed).toContain("1 · 湖畔酒店")
  const missing = render(...select("c").blocks)
  expect(missing).not.toContain("在行程地图定位")
  expect(missing).not.toContain("<figure")
  expect(missing).toContain("所选住宿缺少坐标")
})

it("对比地图保留各酒店外链，仅已选住宿可直接定位", () => {
  const html = render(
    { type: "choices", id: "stay", title: "住宿", kind: "stay", selectedId: "a",
      options: [{ id: "a", title: "码头酒店", point: pier }, { id: "b", title: "湖畔酒店", point: west }] },
    { type: "map", id: "map", title: "对比", points: [pier, west] },
  )
  expect(html.match(/在 OpenStreetMap 查看/g)).toHaveLength(2)
  expect(html).toContain("在行程地图定位武林门码头")
  expect(html).not.toContain("在行程地图定位西湖")
})

it("定位时焦点与滚动分离，返回时恢复发起按钮，遵循减少动态效果设置", () => {
  const focus = vi.fn()
  const scrollIntoView = vi.fn()
  const area = { scrollIntoView: vi.fn() } as unknown as HTMLElement
  const button = { focus, scrollIntoView } as unknown as HTMLElement
  vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) })
  try {
    reveal(button, area)
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(area.scrollIntoView).toHaveBeenCalledWith({ block: "center", inline: "nearest", behavior: "auto" })
    expect(scrollIntoView).not.toHaveBeenCalled()
    reveal(button)
    expect(scrollIntoView).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
