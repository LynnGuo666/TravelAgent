import type { FlightSegment } from "@travel/domain"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { FlightSegments, transferLabel } from "../src/flight-segments.js"

const inbound: FlightSegment = {
  flightNumber: "XY102", origin: "出发机场", destination: "正定国际机场",
  departureAt: "2027-04-01T16:50", arrivalAt: "2027-04-01T18:35",
}
const outbound: FlightSegment = {
  flightNumber: "XY206", origin: "正定", destination: "目的机场",
  departureAt: "2027-04-02T18:45", arrivalAt: "2027-04-02T21:30",
}

it("跨日中转显示完整的间隔分钟，保留到、离机场与当地日期", () => {
  const segments = [inbound, outbound]
  expect(transferLabel(segments)).toBe("石家庄正定中转 · 1450 分钟")
  const html = renderToStaticMarkup(<FlightSegments segments={segments} />)
  expect(html).toContain("石家庄正定国际机场")
  expect(html).toMatch(/到达 2027-04-01 .*18:35.*石家庄正定中转 · 等待 1450 分钟（24 小时 10 分）.*起飞 2027-04-02 .*18:45/)
})

it("同航班经停、不同航班中转分别标注地点和停留时间", () => {
  const via = { ...outbound, flightNumber: "xy 102", departureAt: "2027-04-01T19:15",
    destination: "盐湖国际机场", arrivalAt: "2027-04-01T21:45" }
  const legs = [inbound, via, { ...outbound, origin: "运城盐湖", departureAt: "2027-04-02T00:15" }]
  expect(transferLabel(legs)).toBe("石家庄正定经停 · 40 分钟、运城盐湖中转 · 150 分钟")
  expect(renderToStaticMarkup(<FlightSegments segments={legs} />)).toContain("停留 40 分钟")
})

it("跨机场有明确偏移量才按实际时差计算，缺失未知时区或负间隔时不猜", () => {
  const first = { ...inbound, destination: "甲机场", arrivalCode: "AAA", arrivalAt: "2027-04-01T19:00:00+02:00" }
  const last = { ...outbound, origin: "乙机场", departureCode: "BBB" }
  expect(transferLabel([first, { ...last, departureAt: "2027-04-01T20:00:00+01:00" }]))
    .toBe("甲机场 → 乙机场（换机场） · 120 分钟")
  expect(transferLabel([first, last])).toContain("时长待核实")
  expect(transferLabel([first, { ...last, departureAt: "2027-04-01T16:00:00Z" }])).toContain("时长待核实")
  expect(transferLabel([{ ...inbound, destination: "未知" }, { ...outbound, origin: "未知" }])).toContain("时长待核实")
})
