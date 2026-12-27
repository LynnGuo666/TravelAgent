import { expect, it } from "vitest"
import { allTimes, matchesTime, filterLabel, type TimeFilter } from "../src/transport-time.js"

const option = { id: "1", title: "A", departureAt: "2027-01-01T22:05:20+08:00", arrivalAt: "2027-01-02T02:30:00+09:00" }
it("按各站当地钟点和分钟边界同时筛选，不改变原始出行日期", () => {
  const filter: TimeFilter = { departure: ["22:05", "23:59"], arrival: ["", "02:30"] }
  expect(matchesTime(option, filter)).toBe(true)
  expect(matchesTime(option, { ...filter, arrival: ["", "02:29"] })).toBe(false)
  expect(matchesTime(option, { ...filter, departure: ["22:06", ""] })).toBe(false)
  expect(matchesTime(option, { ...allTimes, departure: ["22:05", "22:05"] })).toBe(true)
})
it("跨午夜覆盖两段，没返回时间的班次在清除对应条件后恢复", () => {
  const filter: TimeFilter = { ...allTimes, departure: ["22:00", "06:00"] }
  expect(filterLabel(filter)).toContain("次日 06:00")
  for (const time of ["22:05", "23:59", "00:01", "06:00"])
    expect(matchesTime({ ...option, departureAt: time }, filter)).toBe(true)
  for (const time of ["06:01", "19:00", "28:00", "未知", undefined]) {
    const row = { ...option, departureAt: time }
    expect(matchesTime(row, filter)).toBe(false)
    expect(matchesTime(row, allTimes)).toBe(true)
  }
})
