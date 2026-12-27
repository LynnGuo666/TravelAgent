import { queryTrip } from '../server/providers/trip.mjs';

const { available, tools } = await queryTrip();
if (!available) {
  console.error('Trip.com 已连接，但未开放只读查询工具。当前不能查询报价。');
  process.exitCode = 2;
} else {
  console.log('Trip.com 工具：', tools.map(tool => tool.name).join(', '));
}
