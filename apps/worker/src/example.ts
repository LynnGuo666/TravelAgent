import type { AgentResult, Point, Quote } from '@travel/domain'

const lake: Point = { name: '曲院风荷', lat: 30.2508, lng: 120.1285, coordinateSystem: 'WGS-84' }
const tea: Point = { name: '龙井村', lat: 30.2202, lng: 120.1002, coordinateSystem: 'WGS-84' }
const bridge: Point = { name: '拱宸桥', lat: 30.3197, lng: 120.1364, coordinateSystem: 'WGS-84' }
const museum: Point = { name: '中国伞博物馆', lat: 30.3193, lng: 120.1338, coordinateSystem: 'WGS-84' }
const quote = (amount: number, basis: Quote['basis']): Quote => ({
  source: '示例数据',
  observedAt: '2026-12-20T10:00:00+08:00',
  amount,
  basis,
  currency: 'CNY',
  status: 'estimate',
  note: '仅用于体验，非实时价格',
})

// Only an explicit demo request can reach this fixture. No provider calls or model access.
export function example(): AgentResult {
  return {
    reply: '第一天沿西湖走到茶山，第二天留给运河与手艺人。试着换一家住处，看看预算会怎么变。',
    page: {
      title: '杭州，湖山与运河之间',
      subtitle: '上海出发 · 两天一夜 · 一个人的慢旅行',
      destination: '杭州',
      travellers: 1,
      startDate: '2027-04-17',
      endDate: '2027-04-18',
      summary: '把最安静的清晨留给西湖。次日去桥西转转，等一班水上巴士，看两岸的老房子慢慢退后。',
      warnings: ['这是一份交互示例。交通、住宿、费用及开放时间仅作演示，不能作为预订依据。'],
      blocks: [
        {
          type: 'timeline',
          id: 'day1',
          date: '2027-04-17',
          title: '沿西湖走进茶山',
          items: [
            { time: '09:30', title: '曲院风荷', note: '从北山街一侧入园，在湖边长椅上吃早饭。', point: lake },
            { time: '11:00', title: '沿杨公堤向南', note: '走到茅家埠就可以歇脚，不必绕完整个西湖。' },
            {
              time: '14:30',
              title: '龙井村喝一杯春茶',
              note: '午饭后乘车进村。下雨就坐在茶室里听雨，天晴再上茶山。',
              point: tea,
            },
            { time: '17:30', title: '回城吃晚饭', note: '留出一小时机动时间，晚上不再安排景点。' },
          ],
        },
        {
          type: 'timeline',
          id: 'day2',
          date: '2027-04-18',
          title: '拱宸桥边的手艺',
          items: [
            {
              time: '09:00',
              title: '拱宸桥与桥西街巷',
              note: '从桥东步行过河，沿着运河慢慢逛。',
              point: bridge,
            },
            {
              time: '10:30',
              title: '看看一把伞怎样做成',
              note: '中国伞博物馆就在桥西，出发前查好当日开放情况。',
              point: museum,
            },
            {
              time: '13:30',
              title: '搭水上巴士往市区',
              note: '如果排队太长，就改坐地铁。回程前预留取行李和前往车站的时间。',
            },
          ],
        },
        { type: 'map', id: 'sights', title: '四个停靠点', points: [lake, tea, bridge, museum] },
        {
          type: 'choices',
          id: 'rail',
          kind: 'transport',
          title: '上海与杭州往返',
          selectedId: 'fast',
          options: [
            {
              id: 'fast',
              title: '高铁往返',
              subtitle: '上海虹桥 · 杭州东',
              description: '上午抵达，第二天傍晚返沪。',
              quote: quote(156, 'person'),
              recommended: true,
            },
            { id: 'slow', title: '普速列车往返', subtitle: '车程更长，留足时间', quote: quote(58, 'person') },
          ],
        },
        {
          type: 'choices',
          id: 'room',
          kind: 'stay',
          title: '住在哪一边',
          selectedId: 'city',
          options: [
            {
              id: 'city',
              title: '武林广场附近的设计旅店',
              description: '两天之间少折返，去运河也方便。',
              quote: { ...quote(328, 'stay'), nights: 1 },
              recommended: true,
            },
            {
              id: 'water',
              title: '桥西河畔的小院',
              description: '第一天多赶一点路，换来第二天一早的运河景色。',
              quote: { ...quote(458, 'stay'), nights: 1 },
            },
          ],
        },
        {
          type: 'choices',
          id: 'extra',
          kind: 'other',
          title: '沿途开销',
          selectedId: 'simple',
          options: [
            { id: 'simple', title: '便餐、茶水与市内交通', quote: quote(240, 'person') },
            { id: 'fine', title: '另加一顿杭帮菜晚餐', quote: quote(360, 'person') },
          ],
        },
        { type: 'budget', id: 'cost', title: '两天的开销', note: '更换交通和住宿后，合计随选择更新。' },
        {
          type: 'checklist',
          id: 'todo',
          title: '出发前',
          items: [
            { id: 'opening', text: '核对博物馆的开放时间', checked: false },
            { id: 'boat', text: '查看水上巴士当日运营公告', checked: false },
            { id: 'gear', text: '带上折叠伞和防滑鞋', checked: false },
          ],
        },
      ],
    },
  }
}
