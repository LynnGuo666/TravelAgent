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
  it("区间起价、旧报价不参与预算，报价日期清晰可见", () => {
    const html = render([
      {
        type: "choices", id: "ticket", title: "门票", kind: "ticket", selectedId: "one",
        options: [{ id: "one", title: "门票", quote: {
          ...quote, status: "starting", basis: "ticket", date: "2027-01-15", amount: 458,
        } }],
      },
      {
        type: "choices", id: "legacy", title: "旧价格", kind: "other", selectedId: "a",
        options: [{ id: "a", title: "旧方案", quote: { ...quote, status: "unverified", observedAt: "" } }],
      }, budget,
    ])
    expect(html).toContain("¥458 起")
    expect(html).toContain("起价对应")
    expect(html).toContain("2027-01-15")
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
