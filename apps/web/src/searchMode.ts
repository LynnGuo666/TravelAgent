import { ArrowLeftRight, Map, Plane, TrainFront } from 'lucide-react'

// Modes only express the user's request. All entry points share the same agent.
export const modes = {
  plan: {
    label: '行程规划',
    icon: Map,
    prefix: '',
    hint: '从上海出发，去杭州慢慢玩三天…',
  },
  flight: {
    label: '机票',
    icon: Plane,
    prefix: '只查机票。',
    hint: '明天上海飞深圳，直飞，上午十点前落地…',
  },
  train: {
    label: '火车票',
    icon: TrainFront,
    prefix: '只查火车票。',
    hint: '周五杭州到上海，下午六点后出发，二等座…',
  },
  transport: {
    label: '空铁对比',
    icon: ArrowLeftRight,
    prefix: '只比较机票和火车票。',
    hint: '下周二上海到北京出差，下午三点前到，比较时间和票价…',
  },
} as const
export type Mode = keyof typeof modes
export const modeKeys = Object.keys(modes) as Mode[]

export function modeFromUrl(search: string): Mode {
  const value = new URLSearchParams(search).get('mode')
  return modeKeys.find((mode) => mode === value) ?? 'plan'
}
