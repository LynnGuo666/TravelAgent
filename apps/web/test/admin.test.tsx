import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { defaultSourcePolicy, SourcePolicySchema, type AdminOverview } from '@travel/domain'
import { adminApi } from '../src/admin/api'
import { Diagnostics, Overview } from '../src/admin/Overview'
import { Sources, moveSource, policyChanged, toggleSource } from '../src/admin/Sources'

const data: AdminOverview = {
  policy: defaultSourcePolicy,
  revision: 10,
  aiConfigured: true,
  remote: false,
  canSaveCredentials: true,
  providers: [
    {
      id: 'rail12306',
      label: '12306',
      description: '铁路',
      enabled: true,
      credential: 'none',
      keySupported: false,
    },
    {
      id: 'amap',
      label: '高德',
      description: '定位',
      enabled: true,
      credential: 'override',
      keySupported: true,
    },
  ],
  stats: { trips: 10, queued: 1, running: 2, failed: 3, completed: 14 },
  recent: [{ status: 'needs_input', updatedAt: '2026-12-27T12:31:01Z' }],
  period: '2026-12',
  usage: [{ tool: 'travel_search_transport', calls: 987, errors: 5 }],
}

const signal = new AbortController().signal
afterEach(() => vi.unstubAllGlobals())

describe('独立管理会话', () => {
  it('只调用同源后台，不携带行程令牌，不缓存或跟随重定向', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json(data))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await adminApi.login('test-only', signal)
    expect(await adminApi.read(signal)).toEqual(data)
    await adminApi.logout(signal)
    expect(fetch.mock.calls.map(([path, options]) => [path, options.method, options.body])).toEqual([
      ['/v1/admin/session', 'POST', '{"key":"test-only"}'],
      ['/v1/admin', 'GET', undefined],
      ['/v1/admin/session', 'DELETE', undefined],
    ])
    for (const [, options] of fetch.mock.calls) {
      expect(options).toMatchObject({
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
      expect(Object.keys(options.headers ?? {})).toEqual(options.body ? ['Content-Type'] : [])
    }
  })

  it.each([401, 404, 429])('保留状态码 %i，丢弃可能包含输入的错误正文', async (status) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ error: { message: 'canary' } }, { status })),
    )
    await expect(adminApi.read(signal)).rejects.toMatchObject({
      status,
      message: expect.not.stringContaining('canary'),
    })
  })

  it('渲染自检说明不会发起请求，显式执行后展示逐项结果', async () => {
    const result = { ok: false, lines: ['样例暂时不可用'] }
    const fetch = vi.fn().mockResolvedValue(Response.json(result))
    vi.stubGlobal('fetch', fetch)
    const props = { running: false, disabled: false, onRun: vi.fn() }
    const html = renderToStaticMarkup(<Diagnostics {...props} />)
    expect(html).toContain('可能消耗供应商额度')
    expect(html).toContain('扩展自检')
    expect(html).not.toContain('checked=')
    expect(fetch).not.toHaveBeenCalled()
    const report = await adminApi.diagnose(signal)
    expect(fetch).toHaveBeenCalledWith(
      '/v1/admin/diagnostics',
      expect.objectContaining({ method: 'POST', body: '{}' }),
    )
    expect(renderToStaticMarkup(<Diagnostics {...props} report={report} />)).toContain(result.lines[0])
    fetch.mockResolvedValueOnce(Response.json(result))
    await adminApi.diagnose(signal, true)
    expect(fetch).toHaveBeenLastCalledWith(
      '/v1/admin/diagnostics',
      expect.objectContaining({ body: '{"extended":true}' }),
    )
  })
})

describe('来源设置', () => {
  it('开关和优先级相互独立，边界不越位，改回原顺序可取消草稿', () => {
    const original = structuredClone(data.policy)
    const disabled = toggleSource(original, 'rail12306')
    expect(disabled.disabled).toEqual(['rail12306'])
    const moved = moveSource(disabled, 'trains', 0, 1)
    expect(SourcePolicySchema.parse(moved)).toEqual(moved)
    expect(moved.priorities.trains).toEqual(['flyai', 'rail12306', 'tuniu'])
    expect(moved.disabled).toEqual(['rail12306'])
    expect(moveSource(moved, 'trains', 0, -1)).toBe(moved)
    expect(moveSource(moved, 'trains', 2, 1)).toBe(moved)
    expect(policyChanged(original, moved)).toBe(true)
    const reverted = toggleSource(moveSource(moved, 'trains', 1, -1), 'rail12306')
    expect(policyChanged(original, reverted)).toBe(false)
    expect(original).toEqual(data.policy)
  })

  it('只提交用户修改的凭据，恢复环境值发送 null', async () => {
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(Response.json(data)))
    vi.stubGlobal('fetch', fetch)
    for (const credentials of [{ amap: 'dummy' }, { amap: null }, undefined]) {
      const update = { revision: 10, policy: data.policy, credentials }
      expect(await adminApi.save(update, signal)).toEqual({ data, conflict: false })
      expect(fetch).toHaveBeenLastCalledWith(
        '/v1/admin/sources',
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify(update),
        }),
      )
    }
  })

  it('版本冲突后只读取最新概况，绝不自动重放密钥或覆盖其他管理员设置', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json(data))
    vi.stubGlobal('fetch', fetch)
    const update = { revision: 9, policy: data.policy, credentials: { amap: 'dummy' } }
    expect(await adminApi.save(update, signal)).toEqual({ data, conflict: true })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenLastCalledWith('/v1/admin', expect.objectContaining({ method: 'GET' }))
    expect(fetch.mock.calls[1][1].body).toBeUndefined()
  })

  it('仅在允许写入时显示凭据操作，远程网关不提供配置入口', () => {
    function render(overrides: Partial<AdminOverview>) {
      return renderToStaticMarkup(
        <Sources
          data={{ ...data, ...overrides }}
          busy={false}
          saving={false}
          onSave={vi.fn()}
          onDraft={vi.fn()}
        />,
      )
    }
    const editable = render({})
    expect(editable).toContain('高德 恢复环境值')
    expect(editable).toContain('高德 更新凭据')
    expect(editable).not.toContain('12306 更新凭据')
    expect(editable).not.toContain('type="password"')
    const noVault = render({ canSaveCredentials: false })
    expect(noVault).toContain('TRAVEL_CREDENTIAL_KEY')
    expect(noVault).not.toContain('高德 更新凭据')
    const remote = render({ remote: true })
    expect(remote).toContain('由远程网关管理')
    expect(remote).not.toContain('role="switch"')
    expect(remote).not.toContain('查询优先级')
    expect(remote).not.toContain('更新凭据')
  })
})

it('概况只显示统计、任务状态与更新时间，不渲染任务内容和行程链接', () => {
  const recent = [{ ...data.recent[0], prompt: 'private-trip', tripId: 'sensitive-id' }]
  const html = renderToStaticMarkup(<Overview data={{ ...data, recent }} />)
  expect(html).toContain('等待补充')
  expect(html).toContain(data.period)
  expect(html).toContain('车次与航班')
  expect(html).toContain('987')
  expect(html).not.toMatch(/private-trip|sensitive-id|href=/)
})

it('无飞猪密钥显示试用模式，允许查询与已联网可用分别说明', () => {
  const source = { ...data.providers[1], id: 'flyai', label: '飞猪', credential: 'missing' as const }
  const html = renderToStaticMarkup(
    <Sources
      data={{ ...data, providers: [source] }}
      busy={false}
      saving={false}
      onDraft={vi.fn()}
      onSave={vi.fn()}
    />,
  )
  expect(html).toContain('试用模式')
  expect(html).not.toContain('缺少凭据')
  expect(html).toContain('联网自检')
})
