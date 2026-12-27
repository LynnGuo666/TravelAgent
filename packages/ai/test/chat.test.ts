import { describe, expect, it, vi } from 'vitest'
import { createChatModel, modelFromEnv, type ChatOptions } from '../src/index.js'

const signal = new AbortController().signal
const options: ChatOptions = { baseURL: 'https://models.test/v1/', apiKey: 'not-real', model: 'local-test' }

function reply(content: string) {
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })
}

describe('Chat Completions 适配器', () => {
  it('带工具的历史能无损传回，模型与凭证只来自配置', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'tool_calls', message: {
        content: null,
        tool_calls: [{ id: 'c2', type: 'function', function: { name: 'map_query', arguments: '{}' } }],
      } }],
    }))
    const model = createChatModel({ ...options, fetchImpl })
    const answer = await model.complete([
      { role: 'system', content: '旅行专家' },
      { role: 'user', content: '杭州东' },
      { role: 'assistant', content: '', calls: [{ id: 'c1', name: 'map_query', arguments: '{}' }] },
      { role: 'tool', callId: 'c1', content: '{"items":[]}' },
    ], [{ name: 'map_query', description: '查询车站', parameters: { type: 'object' } }], signal)
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(String(url)).toBe('https://models.test/v1/chat/completions')
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer not-real' })
    expect(init?.redirect).toBe('error')
    const sent = JSON.parse(String(init?.body))
    expect(sent).toMatchObject({ model: 'local-test', stream: false, tool_choice: 'auto' })
    expect(sent.messages[2].tool_calls[0].function.name).toBe('map_query')
    expect(sent.messages[3].tool_call_id).toBe('c1')
    expect(sent.tools[0].type).toBe('function')
    expect(answer.calls).toEqual([{ id: 'c2', name: 'map_query', arguments: '{}' }])
  })

  it('没有模型配置时拒绝运行，回环地址兼容无密钥模型', () => {
    expect(() => modelFromEnv({})).toThrow(/TRAVEL_AI_MODEL/)
    expect(() => modelFromEnv({ TRAVEL_AI_BASE_URL: 'http://127.0.0.1:1234/v1', TRAVEL_AI_MODEL: 'local' }))
      .not.toThrow()
    expect(() => createChatModel({ ...options, baseURL: 'https://models.test?key=private' })).toThrow()
  })

  it('对短期限流进行重试，不回显错误体', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('sensitive', { status: 429, headers: { 'retry-after': '0.001' } }))
      .mockResolvedValueOnce(reply('可以继续'))
    const model = createChatModel({ ...options, fetchImpl })
    await expect(model.complete([], [], signal)).resolves.toEqual({ content: '可以继续', calls: [] })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    fetchImpl.mockResolvedValueOnce(new Response('sensitive', { status: 401 }))
    await expect(model.complete([], [], signal)).rejects.toMatchObject({ status: 401, message: expect.not.stringContaining('sensitive') })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('用户中止请求会终止等待，不再重试', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
      controller.abort(new Error('cancelled'))
      throw new Error('upstream timeout')
    })
    await expect(createChatModel({ ...options, fetchImpl }).complete([], [], controller.signal)).rejects.toThrow('cancelled')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('拒绝截断和无效响应', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'length', message: { content: '{' } }] }))
      .mockResolvedValueOnce(new Response('not json'))
    const model = createChatModel({ ...options, fetchImpl })
    await expect(model.complete([], [], signal)).rejects.toMatchObject({ code: 'AI_TRUNCATED' })
    await expect(model.complete([], [], signal)).rejects.toMatchObject({ code: 'AI_INVALID_REPLY' })
  })
})
