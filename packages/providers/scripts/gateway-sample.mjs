import { parseMcpResponse } from '../server/mcp-response.mjs';

export const origins = Object.freeze({
  ota: 'http://127.0.0.1:4176', rail: 'http://127.0.0.1:4177',
  dida: 'http://127.0.0.1:4178', data: 'http://127.0.0.1:4179',
});

// Only send credentials to the local service that handles the corresponding query.
// A deployment may already have Dida configured at the aggregate gateway.
export async function requestSample(service, body, { env = process.env, request = fetch } = {}) {
  if (!Object.hasOwn(origins, service)) throw new Error('未知本机服务');
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (service === 'data' && env.TRAVEL_MCP_TOKEN) headers.Authorization = 'Bearer ' + env.TRAVEL_MCP_TOKEN;
  const tool = body.method === 'tools/call' && body.params?.name;
  if ((service === 'dida' && tool === 'dida_search_hotels') || (service === 'data' && tool === 'travel_search_stays')) {
    const key = env.DIDA_API_KEY?.trim();
    if (key) headers['X-Dida-Key'] = key;
    else if (service === 'dida') throw new Error('本机未配置 DIDA_API_KEY');
  }
  let response;
  let text;
  try {
    response = await request(origins[service] + '/mcp', {
      method: 'POST', headers, redirect: 'error', body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
    });
    if (response.ok) text = await response.text();
  } catch (error) {
    throw new Error(error?.name === 'TimeoutError' ? '请求超时' : '连接失败或发生重定向');
  }
  if (!response.ok) throw new Error('HTTP ' + response.status);
  if (!text.trim()) throw new Error('服务返回空响应');
  let data;
  try { data = parseMcpResponse(text, body.id); } catch { throw new Error('无法解析 MCP 响应'); }
  if (data?.jsonrpc !== '2.0' || data.id !== body.id) throw new Error('MCP 协议或请求编号不匹配');
  if (data.error || data.result?.isError) throw new Error('MCP 工具调用失败');
  if (!data.result || typeof data.result !== 'object') throw new Error('缺少 MCP 结果');
  return data.result;
}

export function sampleCount(service, result) {
  const text = Array.isArray(result.content) && result.content.find(item => item?.type === 'text')?.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('工具未返回可验证的内容');
  let value;
  try { value = JSON.parse(text); } catch { throw new Error('工具返回的内容不是有效 JSON'); }
  if (value?.configured === false) throw new Error('数据源未配置');
  if (value?.ok === false || value?.success === false) throw new Error('数据源查询失败');
  if (service === 'rail') {
    for (const [city, code] of [['上海', 'SHH'], ['杭州', 'HZH']]) {
      if (value?.[city]?.station_name !== city || value[city].station_code !== code)
        throw new Error('未匹配上海和杭州对应的车站名称与代码');
    }
    return 2;
  }
  const direct = service === 'dida';
  const hotels = direct ? value?.hotelInformationList : value?.hotels;
  if (!Array.isArray(hotels)) throw new Error('缺少酒店列表');
  if (!direct && (value.ok !== true || value.count !== hotels.length)) throw new Error('聚合层状态或酒店数量不匹配');
  if (!hotels.length) throw new Error('样例未返回酒店，无法验证有数据');
  const count = hotels.filter(hotel => {
    const id = direct ? hotel?.hotelId : hotel?.id;
    const validId = typeof id === 'string' ? id.trim() && !/^dida-\d+$/.test(id) : Number.isFinite(id) && id > 0;
    return validId && typeof hotel.name === 'string' && hotel.name.trim() && hotel.name.trim() !== '未命名酒店';
  }).length;
  if (!count) throw new Error('未返回可识别的酒店名称与编号');
  return count;
}
