// 本地和独立部署的 OTA 网关使用同一组机票筛选条件。飞猪的起止小时均包含在内。
export const flyaiFlightProperties = {
  flightMode: { type: 'string', enum: ['direct', 'transfer'], description: '直达或中转，省略时均查询。' },
  startHour: { type: 'integer', minimum: 0, maximum: 23, description: '出发当地起始小时，含该小时。' },
  endHour: { type: 'integer', minimum: 0, maximum: 23, description: '出发当地结束小时，含该小时。' },
  sortType: { type: 'integer', minimum: 1, maximum: 8, description: '1 价格降序，2 推荐，3 价格升序，4 时长升序，5 时长降序，6 早出发，7 晚出发，8 直达优先。' },
};

const flags = {
  sortType: '--sort-type', flightMode: '--journey-type',
  startHour: '--dep-hour-start', endHour: '--dep-hour-end',
};
const modes = { direct: '1', transfer: '2' };

export function flyaiFlightArgs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['origin', 'destination', 'date'].includes(key) && !Object.hasOwn(flags, key))) {
    throw new Error('无效飞猪机票参数');
  }
  const args = [];
  for (const [key, flag] of Object.entries(flags)) {
    const value = input[key] === undefined && key === 'sortType' ? 3 : input[key];
    if (value === undefined) continue;
    const schema = flyaiFlightProperties[key];
    const valid = schema.enum ? schema.enum.includes(value)
      : Number.isInteger(value) && value >= schema.minimum && value <= schema.maximum;
    if (!valid) throw new Error('无效飞猪机票参数 ' + key);
    args.push(flag, key === 'flightMode' ? modes[value] : String(value));
  }
  if (input.startHour > input.endHour) throw new Error('无效飞猪机票出发时间范围');
  return args;
}

// 将适配器生成的有限 CLI 参数还原成 MCP 的结构化输入，禁止直接透传任意 flags。
const fields = new Map(Object.entries({ origin: '--origin', destination: '--destination', date: '--dep-date', ...flags })
  .map(([key, flag]) => [flag, key]));
export function flyaiFlightInput(args) {
  const input = {};
  for (let i = 1; i < args.length; i += 2) {
    const key = fields.get(args[i]);
    const value = args[i + 1];
    if (!key || Object.hasOwn(input, key) || typeof value !== 'string') throw new Error('无效飞猪机票参数');
    if (key === 'flightMode') {
      if (value !== modes.direct && value !== modes.transfer) throw new Error('无效飞猪机票参数 flightMode');
      input.flightMode = value === modes.direct ? 'direct' : 'transfer';
    } else if (Object.hasOwn(flags, key)) {
      if (!/^\d{1,2}$/.test(value)) throw new Error('无效飞猪机票参数 ' + key);
      input[key] = Number(value);
    } else input[key] = value;
  }
  flyaiFlightArgs(input);
  return input;
}
