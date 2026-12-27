import { describe, expect, it } from "vitest"
import { connectPoints, groupPins, pointForMap, tileCoverage } from "../src/geo.js"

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

describe("密集地点", () => {
  const xy = (x: number, y = 100) => ({ x, y })

  it("单个地点与有足够间距的地点保留独立序号，缩小时按可见点的距离归组", () => {
    expect(groupPins([xy(4)], null)).toEqual([{ anchor: 0, indices: [0] }])
    const stops = [xy(0), xy(60), xy(40)]
    expect(groupPins(stops, null)).toEqual([
      { anchor: 0, indices: [0] },
      { anchor: 1, indices: [1, 2] },
    ])
    expect(groupPins(stops.map(p => xy(p.x * 3)), null)).toHaveLength(3)
  })

  it("同坐标的地点可以逐个选中，所选标记保留真实位置，组内站序不变", () => {
    const stops = [xy(27), xy(27), xy(27), xy(80)]
    const original = structuredClone(stops)
    for (const index of [0, 1, 2]) {
      expect(groupPins(stops, index)).toEqual([
        { anchor: index, indices: [0, 1, 2] },
        { anchor: 3, indices: [3] },
      ])
    }
    expect(stops).toEqual(original)
  })

  it("窄屏密集点不会相互遮挡，每个地点均可选择", () => {
    const stops = [
      xy(180, 99), xy(152, 68), xy(177, 108), xy(149, 46), xy(149, 46), xy(116, 206),
      xy(141, 171), xy(154, 179), xy(160, 193), xy(137, 158), xy(168, 153),
    ]
    stops.forEach((_, selected) => {
      const groups = groupPins(stops, selected)
      expect(groups.map(group => group.anchor)).toContain(selected)
      expect(groups.flatMap(group => group.indices).sort((a, b) => a - b)).toEqual(stops.map((_, i) => i))
      for (const group of groups) {
        const a = stops[group.anchor]!
        for (const other of groups) {
          if (other === group) continue
          const b = stops[other.anchor]!
          expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(44)
        }
      }
    })
  })
})

describe("底图覆盖状态", () => {
  const viewport = { top: 0, bottom: 320, left: 0, right: 360 }
  const a = { ...viewport, zoom: 11, right: 180, state: "loaded" } as const
  const b = { ...viewport, zoom: 11, left: 180, state: "pending" } as const

  it("首张成功仍等待其他瓦片，慢网超时显示降级，迟到的请求可恢复", () => {
    expect(tileCoverage([a, b], viewport, 11)).toBe("waiting")
    expect(tileCoverage([a, b], viewport, 11, true)).toBe("partial")
    expect(tileCoverage([b], viewport, 11, true)).toBe("no-tiles")
    expect(tileCoverage([a, { ...b, state: "loaded" }], viewport, 11)).toBe("ready")
  })

  it("区分部分失败与全部失败，缩放和平移后忽略旧区域错误", () => {
    const failure = { ...b, state: "failed" } as const
    expect(tileCoverage([a, failure], viewport, 11.25)).toBe("partial")
    expect(tileCoverage([failure], viewport, 11)).toBe("no-tiles")
    expect(tileCoverage([a, failure], { ...viewport, right: 180 }, 11)).toBe("ready")
    expect(tileCoverage([failure, { ...a, zoom: 12 }], viewport, 11.75)).toBe("ready")
  })
})
