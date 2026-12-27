import { expect, it } from 'vitest'
import { defaultSourcePolicy, SourcePolicySchema } from '../src/index.js'
it('来源顺序必须完整，不接受未知、重复、跨类别来源或额外权限', () => {
  const valid = {
    ...defaultSourcePolicy,
    disabled: ['trip', 'flyai'],
    priorities: { ...defaultSourcePolicy.priorities, trains: ['tuniu', 'rail12306', 'flyai'] },
  }
  expect(SourcePolicySchema.parse(valid)).toEqual(valid)
  for (const invalid of [
    { disabled: ['other'] },
    { disabled: ['trip', 'trip'] },
    { enabled: true },
    ...[
      ['tuniu', 'flyai'],
      ['tuniu', 'rail12306', 'tuniu'],
      ['tuniu', 'rail12306', 'duffel'],
    ].map((trains) => ({ priorities: { ...valid.priorities, trains } })),
  ]) {
    expect(SourcePolicySchema.safeParse({ ...valid, ...invalid }).success).toBe(false)
  }
})
