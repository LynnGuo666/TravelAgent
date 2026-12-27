import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { TravelPage } from "../src/index.js"
import { hasDayLabel } from "../src/format.js"

it("只在标题已包含同一天时省去日标签，不混淆其他年份、月份或多日", () => {
  const day = "2027-01-05"
  expect(hasDayLabel("第 1 天 · 1 月 5 日 周二", day)).toBe(true)
  expect(hasDayLabel("去程（2027年01月05日）", day)).toBe(true)
  for (const other of ["11月5日", "1月15日", "2026年1月5日", "1月5日、1月7日", "第 1 天"]) {
    expect(hasDayLabel(other, day)).toBe(false)
  }
})

it("交通标题与日程去重后仍可查完整日期、提醒和位置精度", () => {
  const html = renderToStaticMarkup(<TravelPage page={{
    title: "湖畔", travellers: 1, warnings: ["有未计费用", "部分坐标待核"],
    blocks: [
      { type: "choices", kind: "transport", title: "去程（1 月 5 日）", id: "out", options: [{
        id: "seat", title: "T1341", departureAt: "2027-01-05T07:08", arrivalAt: "2027-01-05T08:01",
        description: "站内步行十分钟",
      }] },
      { type: "timeline", title: "1 月 5 日 周二", id: "first", date: "2027-01-05", items: [
        { title: "运河广场", point: { name: "运河广场", lat: 30.2, lng: 120.1 } },
      ] },
    ],
  }} />)
  expect(html).toMatch(/有未计费用.*另 1 条.*<\/summary>.*部分坐标待核/)
  expect(html).toMatch(/<\/summary>.*出发日 2027-01-05/)
  expect(html).not.toContain("1月5日周二")
  expect(html).toContain("运河广场的大致位置")
  expect(html).toContain("大致位置")
})
