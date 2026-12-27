import type { Option, Quote } from "@travel/domain"
import { describe, expect, it } from "vitest"
import { orderTransport, type TransportOrder } from "../src/transport-order.js"

const day = "2027-01-05"
function fare(id: string, amount: number | null, changes?: Partial<Quote>): Option {
  return {
    id, title: id, departureAt: day + "T09:00",
    quote: {
      amount, source: "查询", observedAt: "2027-01-01", date: day,
      status: "quoted", currency: "CNY", basis: "person", ...changes,
    },
  }
}

function ids(options: Option[], key: TransportOrder) {
  return orderTransport(options, key).options.map(item => item.id)
}

describe("交通备选排序", () => {
  it("只比较同口径的查询价，未核、错日、估算和缺失报价稳定排在后面", () => {
    const options = [
      fare("待核", 1, { status: "unverified" }), fare("全价", 580), fare("估算", 2, { status: "estimate" }),
      fare("错日", 3, { date: "2027-01-06" }), fare("缺价", null), fare("优惠", 260),
      fare("起价", 4, { status: "starting" }), fare("同价", 260), fare("缺日期", 5, { date: undefined }),
    ]
    const original = structuredClone(options)
    expect(ids(options, "price")).toEqual(["优惠", "同价", "全价", "待核", "估算", "错日", "缺价", "起价", "缺日期"])
    expect(options).toEqual(original)
  })

  it("跨币种、按人和按组混用、仅一条可比价或同价时不提供低价排序", () => {
    const first = fare("甲", 120)
    const second = fare("乙", 90)
    expect(orderTransport([first, second], "price").current).toBe("price")
    for (const options of [
      [first, second, fare("美元", 20, { currency: "USD" })],
      [first, second, fare("团体", 800, { basis: "group" })],
      [first, fare("参考", 50, { status: "unverified" })],
      [first, fare("乙", 120)],
      [fare("甲", 80, { currency: "XXX" }), fare("乙", 60, { currency: "XXX" })],
    ]) {
      const result = orderTransport(options, "price")
      expect(result.available).toEqual(["recommended"])
      expect(result.current).toBe("recommended")
      expect(result.options).toEqual(options)
    }
  })

  it("车站当地时刻跨日排序，错误日期和缺少日期的时刻不能排在最前", () => {
    const options = [
      { id: "甲", title: "甲", departureAt: day + "T18:00:00+08:00", arrivalAt: "2027-01-06T01:00:00" },
      { id: "乙", title: "乙", departureAt: day + " 20:00", arrivalAt: day + "T23:30" },
      { id: "丙", title: "丙", departureAt: "05:00", arrivalAt: "2026-02-30T08:00" },
    ]
    expect(ids(options, "departure")).toEqual(["甲", "乙", "丙"])
    expect(ids(options, "arrival")).toEqual(["乙", "甲", "丙"])
    expect(orderTransport(options, "duration").available).not.toContain("duration")
  })

  it("按方式或时长排序都保留完整集合，旧标签和车次前缀不参与推断", () => {
    const options: Option[] = [
      { id: "旧", title: "G101", tags: ["1 分钟"] },
      { id: "空", title: "G102", transportMode: "flight", durationMinutes: 150 },
      { id: "铁", title: "MU103", transportMode: "train", durationMinutes: 300, recommended: true },
    ]
    expect(ids(options, "recommended")).toEqual(["铁", "旧", "空"])
    expect(ids(options, "train")).toEqual(["铁", "空", "旧"])
    expect(ids(options, "flight")).toEqual(["空", "铁", "旧"])
    expect(ids(options, "duration")).toEqual(["空", "铁", "旧"])
    expect(orderTransport(options.slice(0, 2), "train").available).toEqual(["recommended"])
  })
})
