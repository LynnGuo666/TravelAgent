import { parseCoordinate } from '../server/providers/coordinates.mjs';

const names = ['mapkit_geocode', 'mapkit_reverse_geocode', 'mapkit_search_places', 'mapkit_directions'];
function decode(line) {
  try { return JSON.parse(line); } catch { throw new Error('地图服务未返回可解析的数据'); }
}

// A crashed service can close stdout with no replies. Count successful
// responses instead of interpreting a lack of explicit errors as success.
export function checkMapkitSample({ error, status, stdout }) {
  if (status !== 0 || error) throw new Error(error?.code === 'ETIMEDOUT' ? '地图服务超时' : '地图服务异常退出');
  const replies = new Map();
  for (const line of stdout.split(/\r?\n/).filter(s => s.trim())) {
    const reply = decode(line);
    if (reply?.jsonrpc !== '2.0' || reply.error || !reply.result || replies.has(reply.id))
      throw new Error('无效或重复的 MCP 响应');
    replies.set(reply.id, reply.result);
  }
  if (replies.get(1)?.serverInfo?.name !== 'mapkit-mcp') throw new Error('初始化未完成');
  const list = replies.get(2)?.tools;
  if (!Array.isArray(list) || !names.every(name => list.some(item => item?.name === name)))
    throw new Error('地图工具列表不完整');
  const result = replies.get(3);
  if (!result || result.isError) throw new Error('地点查询失败，请检查网络及系统地图服务');
  const payload = decode(result.content?.find(item => item.type === 'text')?.text);
  const first = payload?.results?.[0];
  const point = parseCoordinate(first?.latitude, first?.longitude);
  if (!first?.name || !point || Math.abs(point.lat - 31.24) > 0.2 || Math.abs(point.lng - 121.49) > 0.2)
    throw new Error('上海外滩样例未返回当地有效地点');
  return { coordinateSystem: payload.coordinateSystem?.startsWith('GCJ-02') ? 'GCJ-02' : '坐标系待核' };
}
