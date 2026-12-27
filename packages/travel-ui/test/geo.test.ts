import { describe, expect, it } from "vitest"
import { connectPoints, pointForMap } from "../src/geo.js"

describe("地图坐标", () => {
  it("保留经纬度顺序并过滤超出 Web Mercator 地图范围的点", () => {
    expect(pointForMap({ lat: 30.1, lng: 120.1 })).toEqual([30.1, 120.1])
    expect(pointForMap({ lat: 86, lng: 120.1 })).toBeNull()
    expect(pointForMap({ lat: 30.1, lng: NaN })).toBeNull()
  })

  it("把同一地点的高德坐标换算到 OSM 底图", () => {
    const loc = { lat: 39.9102265, lng: 116.4037136, coordinateSystem: "GCJ-02" } as const
    const projected = pointForMap(loc)
    expect(projected?.[0]).toBeCloseTo(39.908823, 4)
    expect(projected?.[1]).toBeCloseTo(116.39747, 4)
    expect(loc.lng).toBe(116.4037136)
  })

  it("跨日期变更线不会画一条横穿全球的折线", () => {
    expect(connectPoints([[22, 179], [23, -179], [25, -170]])).toEqual([[22, 179], [23, 181], [25, 190]])
  })
})
