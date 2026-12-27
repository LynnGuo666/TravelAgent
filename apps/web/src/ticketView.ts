import type { Page } from '@travel/domain'

// The same conversation can move between fares and a full itinerary on any revision.
export function ticketView(source: Page | null): { page: Page | null; tickets: boolean } {
  const plan = { page: source, tickets: false }
  if (!source) return plan
  const choices = source.blocks.filter((block) => block.type === 'choices')
  if (!choices.length || choices.some((block) => block.kind !== 'transport')) return plan
  for (const block of source.blocks) {
    if (block.type === 'budget' || block.type === 'text' || block.type === 'choices') continue
    // Old pages sometimes repeat a single selected train as the entire day's agenda.
    // Keep actual schedules, connection conflicts, notes and maps in the full view.
    if (block.type !== 'timeline' || block.items.length !== 1) return plan
    const item = block.items[0]
    const group = choices.find((group) => group.id === item.choiceId)
    const option = group?.options.find((row) => row.id === group.selectedId)
    if (!option || item.conflict || item.point || item.activity) return plan
    const route = [option.origin, option.destination].filter(Boolean).join(' → ')
    if (item.title !== [option.title, route].filter(Boolean).join(' · ')) return plan
    if (item.note && item.note !== option.subtitle) return plan
  }
  const blocks = [...choices, ...source.blocks.filter((b) => b.type === 'budget' || b.type === 'text')]
  return { page: { ...source, blocks }, tickets: true }
}
