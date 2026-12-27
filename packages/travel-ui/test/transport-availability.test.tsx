import type { Option } from "@travel/domain"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { TravelPage } from "../src/index.js"

const train: Option = {
  id: "rail", title: "G123", departureAt: "2027-01-08T09:10:00", arrivalAt: "2027-01-08T10:02:00",
  origin: "上海虹桥", destination: "杭州东", subtitle: "二等座", durationMinutes: 52,
  quote: { amount: null, currency: "CNY", status: "unverified", source: "12306", basis: "person",
    observedAt: "2026-12-30T12:00:00Z", note: "历史报价，需重新查询" },
}

function display(options: Option[], selectedId?: string) {
  return renderToStaticMarkup(<TravelPage onAction={() => {}} page={{ title: "差旅", blocks: [
    { id: "rail", type: "choices", kind: "transport", title: "去程", options, selectedId },
  ] }} />)
}

it("历史无可售席别单列，缺报价的班次仍可选，避免把币种校验当成出行提示", () => {
  const old = { ...train, id: "old", title: "G124", tags: ["价格待核"], recommended: true,
    quote: { ...train.quote!, note: "无可售席别 · 旧页按人民币展示，原始币种待核 · 价格不完整 · 历史报价，需重新查询" } }
  const html = display([old, train])
  const [shown, more] = html.split('<details class="tj-unavailable"')
  expect(shown).toContain("G123")
  expect(shown).not.toMatch(/G124|type="radio"[^>]*disabled/)
  expect(more).toMatch(/未查到可售席别.*type="radio"[^>]*disabled.*G124.*未查到余票/)
  expect(html).not.toMatch(/原始币种|价格待核|价格不完整/)
  expect(display([old, train], "old")).toMatch(/class="tj-unavailable" open=.*checked=/)
})

it("换乘信息优先显示，长说明、车厢标签和来源只在详情展示", () => {
  const [shown, detail] = display([{ ...train, tags: ["静音车厢", "嘉兴南换乘 · 30 分钟"] }]).split("<details")
  expect(shown).toMatch(/G123.*52分钟.*嘉兴南换乘 · 30 分钟.*09:10.*杭州东.*二等座/)
  expect(shown).not.toMatch(/静音车厢|历史报价|12306/)
  expect(detail).toMatch(/静音车厢.*12306.*历史报价/)
})

it("同车分段合并重复文字，保留分段站点与不同席别", () => {
  const split: Option = { ...train, title: "G123 → G123", transportMode: "train", tags: ["同车分段 嘉兴南停留 2分钟"] }
  const html = display([{ ...split, subtitle: "二等座 / 二等座" }])
  expect(html).toContain("同车分段 嘉兴南停留 2分钟")
  expect(html).not.toMatch(/G123 → G123|二等座 \/ 二等座/)
  expect(display([{ ...split, subtitle: "二等座 / 一等座" }])).toContain("二等座 / 一等座")
})
