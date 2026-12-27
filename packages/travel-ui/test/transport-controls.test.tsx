import type { Block, Option } from "@travel/domain"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { TravelPage } from "../src/index.js"

const flight: Option = { id: "air", title: "MU123", transportMode: "flight", durationMinutes: 125 }
const train: Option = { id: "rail", title: "G456", transportMode: "train", durationMinutes: 240 }

function preview(options: Option[], changes?: Partial<Extract<Block, { type: "choices" }>>) {
  return renderToStaticMarkup(<TravelPage page={{
    title: "差旅", travellers: 1,
    blocks: [{ type: "choices", kind: "transport", id: "out", title: "去程", options, ...changes }],
  }} />)
}

it("只读页允许本地排序，推荐排在前面且原选项仍可见、不可改选", () => {
  const trains = Array.from({ length: 5 }, (_, i) => ({ ...train, id: "rail-" + i, recommended: true }))
  const html = preview([flight, ...trains], { selectedId: flight.id })
  const trigger = html.match(/<button[^>]*aria-label="去程排序，当前推荐优先"[^>]*>/)?.[0]
  expect(trigger).toContain('aria-haspopup="true"')
  expect(trigger).not.toContain("disabled")
  expect(html).toMatch(/role="img" aria-label="火车".*G456.*4小时.*role="img" aria-label="飞机".*MU123.*2小时5分/)
  expect(html).toMatch(/<input type="radio" disabled=""[^>]*checked=""[^>]*value="air"/)
  expect(html.match(/type="radio"/g)).toHaveLength(5)
  expect(html).toContain("再看 1 个方案")
})

it("仅在同组有足够可比信息时显示排序入口，历史班次不靠编号猜方式", () => {
  expect(preview([flight, train])).toContain("去程排序，当前默认排序")
  expect(preview([flight])).not.toContain("去程排序")
  expect(preview([flight, train], { kind: "plan" })).not.toMatch(/去程排序|aria-label="飞机"|2小时5分/)
  const legacy = preview([{ id: "a", title: "G234", tags: ["54 分钟"] }, { id: "b", title: "CA123" }])
  expect(legacy).not.toMatch(/去程排序|aria-label="火车"|aria-label="飞机"/)
  expect(legacy).toContain("54 分钟")
})

it("新版结构化耗时与旧标签并存时仅显示一次，保留余票", () => {
  const html = preview([{ ...train, durationMinutes: 53, tags: ["53 分钟", "余 3 张"] }])
  expect(html.match(/53\s*分钟/g)).toHaveLength(1)
  expect(html).toContain("余 3 张")
})
