// The standalone Node MCP server also loads these modules, without a TypeScript loader.
const defaults = {
  trains: ['rail12306', 'flyai', 'tuniu'],
  flights: ['flyai', 'tuniu', 'duffel'],
  attractions: ['flyai', 'tuniu'],
  map: ['amap', 'mapkit', 'osm'],
};

export const singleSources = {
  travel_trip_discover: 'trip',
  travel_trip_search: 'trip',
  travel_search_stays: 'dida',
  travel_search_places: 'flyai',
};

const ids = new Set([...Object.values(defaults).flat(), ...Object.values(singleSources)]);

// 校验并复制宿主传入的策略，避免请求参数或其他任务修改当前工具集。
// 未自定义时保留原始调用习惯（如 MapKit 优先驾车、12306 失败时并查两个 OTA）。
export function resolvePolicy(policy) {
  if (policy === undefined) return undefined;
  const disabled = policy?.disabled;
  if (!Array.isArray(disabled) || !disabled.every(id => ids.has(id)) || new Set(disabled).size !== disabled.length) {
    throw new Error('数据源禁用列表无效');
  }
  const priorities = {};
  for (const [name, values] of Object.entries(defaults)) {
    const order = policy.priorities?.[name];
    if (!Array.isArray(order) || order.length !== values.length || !values.every(id => order.includes(id))) {
      throw new Error(`数据源优先级无效：${name}`);
    }
    // 只覆盖变更的组。禁用酒店或 Trip 不应改变路线和车次的默认回退。
    const enabled = order.filter(id => !disabled.includes(id));
    if (enabled.length !== values.length || enabled.some((id, i) => id !== values[i])) priorities[name] = enabled;
  }
  return disabled.length || Object.keys(priorities).length ? { disabled: [...disabled], priorities } : undefined;
}
