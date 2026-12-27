import { describe, expect, it } from "vitest"
import { dateLabel, departure, money, observedTime, safeUrl } from "../src/format.js"

describe("行程格式与外链", () => {
  it("显示币种且不把均价或小数取整", () => {
    expect(money(108.5, "CNY")).toBe("¥108.50")
    expect(money(123.456, "KWD")).toBe("KWD 123.456")
    expect(money(21000, "JPY")).toBe("JPY 21,000")
    expect(money(0, "CNY")).toBe("¥0")
  })
  it("跨时区航班时刻保留出发地和到达地各自的日期", () => {
    expect(departure("2027-01-05T23:58:00-08:00")).toEqual({ date: "2027-01-05", time: "23:58" })
    expect(departure("2027-01-06T08:20:00+09:00")).toEqual({ date: "2027-01-06", time: "08:20" })
    expect(dateLabel("2027-01-06")).toContain("1月6日")
  })
  it("查询时间统一到北京时间，旧行程缺失的数据不造时间", () => {
    expect(observedTime("")).toBeUndefined()
    expect(observedTime("unknown")).toBeUndefined()
    expect(observedTime("2027-01-05T23:00:00Z")).toContain("07:00 北京时间")
  })
  it("仅接受无凭据的绝对 HTTPS 地址", () => {
    expect(safeUrl("https://example.org/ticket")).toBe("https://example.org/ticket")
    for (const address of ["javascript:alert(1)", "http://example.org", "//bad.example.org", "https://good.example.org@bad.example.org"]) {
      expect(safeUrl(address)).toBeUndefined()
    }
  })
})
