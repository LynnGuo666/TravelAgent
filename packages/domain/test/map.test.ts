import { it, expect } from 'vitest'
import { type Block, validatePage } from '../src/index.js'
const a = { name: '湖边酒店', lat: 30, lng: 120 }
const b = { name: '运河酒店', lat: 30.1, lng: 120.1 }
const activity = { name: '公园', lat: 30.2, lng: 120.2 }
const route: Block = { type: 'map', id: 'map', title: '行程', points: [activity, a, activity] }
function choose(selectedId: string, map: Block = route) {
  const room: Block = {
    type: 'choices',
    kind: 'stay',
    id: 'r',
    title: '住宿',
    selectedId,
    options: [
      { id: 'a', title: a.name, point: a },
      { id: 'b', title: b.name, point: b },
      { id: 'c', title: '没有坐标' },
    ],
  }
  return validatePage({ title: '杭州', blocks: [map, room] }).blocks[0] as Extract<Block, { type: 'map' }>
}
it('改选酒店后更新地图，缺少坐标时隐藏旧点并能原位恢复', () => {
  const original = choose('a')
  const second = choose('b', original)
  expect(second.points).toEqual([activity, { ...b, choiceId: 'r' }, activity])
  const unknown = choose('c', second)
  expect(unknown.points).toEqual([activity, activity])
  expect(unknown.unlocated).toEqual([{ choiceId: 'r', index: 1 }])
  expect(choose('a', unknown)).toEqual(original)
  expect(validatePage({ title: '无关', blocks: [{ ...route, points: [activity] }] }).blocks[0]).toMatchObject(
    { points: [activity] },
  )
  expect(() => validatePage({ title: '失效', blocks: [original] })).toThrow('关联住宿已移除')
})
it('保留多家酒店的比较图，拒绝空地图', () => {
  const comparison = { ...route, points: [a, b] }
  expect(choose('b', choose('a', comparison))).toEqual(comparison)
  expect(() => choose('a', { ...route, points: [] })).toThrow(/地图/)
})
