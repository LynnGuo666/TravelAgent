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

const connection: Option = {
  id: "connection", title: "CA101 · CA201", transportMode: "flight", tags: ["经停或换乘 1 次"],
  origin: "龙嘉", destination: "双流", departureAt: "2027-01-08T12:40", arrivalAt: "2027-01-09T00:25",
  flightSegments: [
    { flightNumber: "CA101", origin: "龙嘉", destination: "首都", arrivalCode: "PEK", arrivalTerminal: "3",
      departureAt: "2027-01-08T12:40", arrivalAt: "2027-01-08T14:40" },
    { flightNumber: "CA201", origin: "首都", departureCode: "PEK", departureTerminal: "T3", destination: "双流",
      departureAt: "2027-01-08T21:10:00+08:00", arrivalAt: "2027-01-09T00:25:00+08:00" },
  ],
}

it("中转站在折叠时可见，航段详情区分当地起飞、到达和跨天", () => {
  const html = preview([connection])
  expect(html).toMatch(/经首都.*<details.*航段详情.*<ol.*各航段当地时间/)
  expect(html).toMatch(/CA101.*起飞 2027-01-08 <b>12:40.*到达 2027-01-08 <b>14:40.*首都 PEK T3/)
  expect(html).toMatch(/CA201.*起飞 2027-01-08 <b>21:10.*到达 2027-01-09 <b>00:25/)
  expect(html).not.toMatch(/经停或换乘|换机场|联程|分开出票/)
  const prior = preview([{ ...connection, flightSegments: undefined }])
  expect(prior).toContain("经停或换乘 1 次")
  expect(prior).not.toContain("航段详情")
})

it("分开出票明确标示换机场，每段按独立来源和核价状态显示，不揣测合计", () => {
  const quote = { basis: "person" as const, source: "甲", observedAt: "2027-01-01T04:00:00Z",
    date: "2027-01-08", amount: null, currency: "CNY", status: "unverified" as const }
  const html = preview([{
    ...connection, separateTickets: true, quote: { ...quote, note: "分开出票，无联程保障，需自行确认行李与重新值机。" },
    flightSegments: connection.flightSegments!.map((segment, i) => i === 0
      ? { ...segment, quote: { ...quote, amount: 400, status: "quoted" } }
      : { ...segment, origin: "大兴", departureCode: "PKX", quote: { ...quote, amount: 600, source: "乙", note: "未含税" } }),
  }])
  expect(html).toMatch(/经首都 → 大兴（换机场）.*分开出票.*<details/)
  expect(html.match(/分开出票/g)).toHaveLength(1)
  expect(html).toContain("合计待核实")
  expect(html).not.toContain("¥1,000")
  expect(html).toContain("¥400 · 每人 · 查询价 · 甲")
  expect(html).toContain("¥600 · 每人 · 待核实 · 乙 · 未含税")
  expect(html.match(/type="radio"/g)).toHaveLength(1)
})

it("已核合价的分开出票选项在收起时也标明购票方式", () => {
  const html = preview([{
    ...connection, separateTickets: true, quote: {
      basis: "person", source: "甲", observedAt: "2027-01-01T04:00:00Z", date: "2027-01-08",
      status: "quoted", amount: 1000, currency: "CNY", note: "分开出票，无联程保障。",
    },
  }])
  expect(html).toMatch(/分开出票.*<details.*无联程保障/)
  expect(html.match(/¥1,000/g)).toHaveLength(1)
})
