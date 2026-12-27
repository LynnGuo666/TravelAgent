import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import type { Block, Quote } from "@travel/domain"
import { TravelPage } from "../src/index.js"

const quote = {
  amount: 217, basis: "stay", currency: "CNY", status: "quoted",
  source: "酒店示例", observedAt: "2027-01-03T06:02:00Z", nights: 2, date: "2027-01-05",
} as const satisfies Quote

const budget: Block = { type: "budget", title: "本次费用", id: "budget" }
function render(blocks: Block[], editable = false) {
  return renderToStaticMarkup(
    <TravelPage page={{ title: "示例", travellers: 2, blocks }} onAction={editable ? () => {} : undefined} />,
  )
}

describe("页面消费统一行程数据", () => {
  it("同日班次共用出发日，报价同日不再重复，保留席别、时刻和查价来源", () => {
    const html = render([{
      type: "choices", kind: "transport", id: "out", title: "去程", options: [{
        id: "train", title: "T1341", subtitle: "二等座 · 有", origin: "上海虹桥", destination: "杭州东",
        departureAt: "2027-01-05T07:08:00", arrivalAt: "2027-01-05T08:01:00",
        quote: { ...quote, source: "12306", amount: 65, basis: "person" },
      }],
    }])
    expect(html.match(/>2027-01-05</g)).toHaveLength(1)
    for (const label of ["二等座 · 有", "07:08", "08:01", "¥65", "每人", "12306", "14:02 北京时间"])
      expect(html).toContain(label)
  })
  it("跨日班次分别显示当地日期，保留与出发日不同的待核票价日期", () => {
    const html = render([{
      type: "choices", kind: "transport", id: "night", title: "夜班车", options: [{
        id: "overnight", title: "K1", departureAt: "2027-01-06T23:50:00", arrivalAt: "2027-01-07T06:30:00",
        quote: { ...quote, basis: "person", status: "unverified", note: "须核对出发日" },
      }],
    }])
    expect(html).toMatch(/2027-01-06.*23:50.*2027-01-07.*06:30/)
    expect(html).toMatch(/待核实.*价格日期.*2027-01-05.*须核对出发日/)
  })
  it("区分每晚报价与整段住宿价格，显示来源和查询日", () => {
    const html = render([{
      type: "choices", id: "stay", title: "住处", kind: "stay", selectedId: "selected",
      options: [
        { id: "selected", title: "西湖店", quote },
        { id: "other", title: "备选", quote: { ...quote, basis: "night", amount: 108.5 } },
      ],
    }, budget])
    expect(html).toContain("酒店示例")
    expect(html).toContain("2027-01-05")
    expect(html).toContain("14:02 北京时间")
    expect(html).toContain("2 晚合计")
    expect(html).toContain("¥108.50")
    expect(html).toContain("每晚")
    expect(html).toContain("查询价小计</span><strong>¥217")
    expect(html).not.toContain("¥434")
  })
  it("整段酒店卡面保留合计和地址，单选框外展开来源、查价说明和多间房提醒", () => {
    const note = "每晚参考价 108.5 CNY · 2晚总价 217 CNY · 需提前一天确认"
    const html = render([{
      type: "choices", id: "hotel", title: "住宿", kind: "stay",
      options: [{ id: "lake", title: "湖边酒店", subtitle: "西湖路 1 号", quote: { ...quote, note },
        description: "出门即可散步", url: "https://example.test/hotel" }],
    }], true)
    const [card, rest] = html.split("</label>")
    expect(card).toMatch(/¥217.*2 晚合计.*西湖路 1 号/)
    expect(card).not.toMatch(/<details|酒店示例|14:02 北京时间|出门即可散步|108.5 CNY/)
    expect(rest).toContain('<details class="tj-stay-details"><summary>')
    expect(rest).toMatch(/核价详情.*<\/summary>.*出门即可散步.*酒店示例.*14:02 北京时间.*多间房请另核总价/)
    expect(rest).toContain(note)
    expect(rest).toMatch(/href="https:\/\/example.test\/hotel".*查看来源.*<\/details>/)
  })
  it("精简车次仍可读取席别和余票，长描述与报价证据只在详情展开", () => {
    const html = render([{
      type: "choices", kind: "transport", id: "out", title: "去程", selectedId: "train", options: [{
        id: "train", title: "T1341", recommended: true, subtitle: "二等座 · 有", tags: ["53 分钟"],
        origin: "上海虹桥", destination: "杭州东", description: "到站后可乘地铁",
        departureAt: "2027-01-05T07:08:00", arrivalAt: "2027-01-05T08:01:00",
        quote: { ...quote, source: "12306", amount: 65, basis: "person", note: "预订前请验价" },
      }],
    }], true)
    const [visible, detail] = html.split("</summary>")
    expect(visible).toMatch(/data-selected="true".*type="radio".*checked=""/)
    expect(visible).toMatch(/T1341.*推荐.*53 分钟.*¥65.*每人.*07:08.*上海虹桥.*08:01.*杭州东/)
    const fare = visible?.match(/aria-describedby="([^"]+)"/)?.[1]
    expect(fare).toBeTruthy()
    expect(visible).toContain('id="' + fare + '">二等座 · 有')
    expect(visible).not.toMatch(/到站后可乘地铁|12306|预订前请验价/)
    expect(detail).toMatch(/到站后可乘地铁.*12306.*预订前请验价/)
  })
  it("重复的酒店名称和多间房提示各显示一次，外部地图入口仍提示位置精度", () => {
    const html = render([{
      type: "choices", id: "hotel", title: "住宿", kind: "stay", options: [{
        id: "stay", title: "湖边酒店", subtitle: "湖边酒店", point: { name: "湖边酒店", lat: 30, lng: 120 },
        quote: { ...quote, note: "按一份住宿报价计算，多间房合计待核实" },
      }],
    }])
    expect(html).not.toContain("tj-subtitle")
    expect(html.match(/多间房/g)).toHaveLength(1)
    expect(html).toMatch(/<\/details>.*在 OpenStreetMap 查看湖边酒店的大致位置，坐标系未确认.*大致位置/)
    expect(html).not.toContain("<span>湖边酒店")
  })
  it("缺价、错日及信息不全的住宿保留原文提示，无须展开", () => {
    const html = render([{
      type: "choices", id: "hotel", title: "住宿", kind: "stay", options: [
        { id: "missing", title: "山庄", quote: { ...quote, amount: null, status: "unverified", note: "未返回总价" } },
        { id: "wrong", title: "旅舍", quote: { ...quote, status: "unverified", note: "价格对应其他日期" } },
        { id: "unknown", title: "客栈", quote: { ...quote, nights: undefined, note: "未返回入住晚数" } },
      ],
    }])
    expect(html).not.toContain("<details")
    for (const text of ["未返回总价", "价格对应其他日期", "未返回入住晚数"]) expect(html).toContain(text)
  })
  it("区间起价、旧报价不参与预算，报价日期清晰可见", () => {
    const html = render([
      {
        type: "choices", id: "ticket", title: "门票", kind: "ticket", selectedId: "one",
        options: [{ id: "one", title: "门票", quote: {
          ...quote, status: "starting", basis: "ticket", visitDate: "2027-01-05", date: "2027-01-15", amount: 458,
          note: "这是区间起价",
        } }],
      },
      {
        type: "choices", id: "legacy", title: "旧价格", kind: "other", selectedId: "a",
        options: [{ id: "a", title: "旧方案", quote: { ...quote, status: "unverified", observedAt: "" } }],
      }, budget,
    ])
    expect(html).toContain("¥458 起")
    expect(html).toContain("计划游玩")
    expect(html).toContain("2027-01-05")
    expect(html).toContain("起价对应")
    expect(html).toContain("2027-01-15")
    expect(html).toMatch(/计划游玩.*2027-01-05.*起价对应.*2027-01-15.*<\/label>.*<\/summary>.*这是区间起价/)
    expect(html).toContain("待核实")
    expect(html).toContain("暂无可计入的报价")
    expect(html).not.toContain("Invalid Date")
    expect(html).not.toContain("¥916")
  })
  it("区分缺价、零价和估算，不跨币种混算", () => {
    const options: Block[] = [
      { amount: null, currency: "CNY", status: "unverified" },
      { amount: 0, currency: "CNY", status: "quoted" },
      { amount: 950, currency: "JPY", status: "estimate" },
    ].map(({ amount, currency, status }, i) => ({
      type: "choices", kind: "ticket", id: String(i), title: "项目" + i, selectedId: "a",
      options: [{ id: "a", title: "票", quote: {
        ...quote, amount, currency, status: status as Quote["status"], basis: "ticket",
      } }],
    }))
    const html = render([...options, budget])
    expect(html).toContain("暂无报价")
    expect(html).toContain("项目0尚未选择或缺少报价")
    expect(html).toContain("查询价小计</span><strong>¥0")
    expect(html).toContain("另计估算</span><strong>JPY 1,900")
    expect(html).not.toContain("¥1,900")
  })
  it("已选项排在预览之后时仍然可见，匿名预览不能修改选择或清单", () => {
    const blocks: Block[] = [
      {
        type: "choices", kind: "plan", id: "choices", title: "备选方案", selectedId: "9",
        options: Array.from({ length: 10 }, (_, i) => ({ id: String(i), title: "方案" + i })),
      },
      { type: "checklist", id: "list", title: "准备", items: [{ id: "a", text: "登机牌", checked: true }] },
    ]
    const html = render(blocks)
    expect(html).toContain("方案9")
    expect(html).toContain("再看 5 个方案")
    expect(html).toContain('disabled=""')
    expect(html).toContain('checked=""')
    expect(render(blocks, true)).not.toContain('disabled=""')
  })
  it("不执行模型提供的 HTML，不提供任意脚本外链，地图可服务端渲染", () => {
    const html = render([
      { type: "text", title: "说明", id: "a", text: "<script>alert(1)</script>" },
      { type: "choices", title: "选择", id: "b", kind: "other", options: [{ id: "none", title: "示例", url: "javascript:alert(1)" }] },
      { type: "map", title: "地点", id: "c", points: [{ name: "<img src=x onerror=alert(0)>", lat: 30, lng: 120 }] },
    ])
    expect(html).not.toContain("<script>")
    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("<img")
    expect(html).toContain("全部 1 个地点")
    expect(html).toContain('data-travel-block="c"')
    expect(html).toContain("WGS-84")
  })
})

describe("日程与备选方案联动", () => {
  it("选早班车时在已选项和日程两处提示冲突，换回晚班车后恢复", () => {
    const id = 'return#"1'
    const day: Block = {
      id: "day-3", type: "timeline", title: "回程日", date: "2027-01-07",
      items: [
        { time: "09:20–10:15", title: "回酒店取行李" },
        { choiceId: id, title: "旧车次", note: "旧席别", time: "10:00–10:40" },
      ],
    }
    const choices: Block = {
      id, type: "choices", title: "返程", kind: "transport", selectedId: "early",
      options: [
        { id: "early", title: "T7552", origin: "杭州东", destination: "上海虹桥", subtitle: "二等座",
          departureAt: "2027-01-07T07:16:00", arrivalAt: "2027-01-07T08:24:00" },
        { id: "late", title: "T7330", origin: "杭州东", destination: "上海虹桥",
          departureAt: "2027-01-07T11:00:00", arrivalAt: "2027-01-07T12:00:00" },
      ],
    }
    const html = render([day, choices], true)
    expect(html).toContain("T7552 · 杭州东 → 上海虹桥")
    expect(html).toContain("07:16–08:24")
    expect(html).toContain("随所选班次更新")
    expect(html).not.toContain("旧车次")
    expect(html).not.toContain("旧席别")
    expect(html.match(/时间冲突/g)).toHaveLength(2)
    expect(html).toContain("回酒店取行李")
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('aria-describedby="')
    const links = [...html.matchAll(/href="#([^"]+)"/g)]
    expect(links).toHaveLength(2)
    for (const [, target] of links) {
      expect(target).not.toContain("return")
      expect(html).toContain('id="' + target + '"')
    }
    const changed = render([day, { ...choices, selectedId: "late" }], true)
    expect(changed).toContain("11:00–12:00")
    expect(changed).not.toContain("时间冲突")
    expect(changed).not.toContain("查看相关日程")
    expect(changed).not.toContain("aria-describedby")
  })

  it("改选住处后沿用入住时间，替换名称地址和坐标，旧的地点链接不残留", () => {
    const html = render([
      {
        id: "hotel", type: "choices", kind: "stay", title: "酒店", selectedId: "lake",
        options: [{
          id: "lake", title: "湖边酒店", subtitle: "湖畔路 6 号", quote,
          point: { lat: 30.1, lng: 120.2, name: "湖畔路" },
        }],
      },
      {
        id: "day-1", type: "timeline", title: "入住日", date: "2027-01-05",
        items: [{
          title: "旧酒店", note: "旧地址", time: "14:30", choiceId: "hotel",
          point: { lat: 32, lng: 118, name: "旧地点" },
        }],
      },
    ])
    expect(html).toContain("随所选住宿更新")
    expect(html).toContain("14:30")
    expect(html).toContain("<h3>湖边酒店</h3>")
    expect(html.match(/湖畔路 6 号/g)).toHaveLength(2)
    expect(html.match(/mlat=30.1/g)).toHaveLength(2)
    expect(html).not.toMatch(/旧酒店|旧地址|旧地点|mlat=32/)
  })
})
