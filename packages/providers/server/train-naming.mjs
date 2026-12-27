// Dates refer to the train's departure date, not to when sales opened.
// https://www.beijing.gov.cn/fuwu/bmfw/sy/jrts/202611/t20261111_4941888.html
// https://www.12306.cn/mormhweb/zxdt/202611/t20261105_46591.html
export const TRAIN_NAMING_CUTOVERS = { regular: '2026-11-25', emu: '2026-12-28' };

export function resolveTrainNaming(date, override = 'auto') {
  if (override === undefined || override === null || override === '' || override === 'auto') {
    if (date < TRAIN_NAMING_CUTOVERS.regular) return 'legacy';
    return date < TRAIN_NAMING_CUTOVERS.emu ? 'transition' : 'next';
  }
  if (!['legacy', 'transition', 'next'].includes(override)) throw new Error('车次命名规则无效');
  return override;
}

const ordinary = { Z: '普速旅客列车', N: '普速旅客列车', V: '普速旅客列车', Y: '旅游列车' };
const emu = { G: '高速旅客列车', D: '动车组', C: '城际旅客列车' };
const categories = {
  legacy: { ...emu, T: '特快', K: '快速', Z: '直达特快' },
  transition: { ...emu, ...ordinary },
  next: { ...emu, ...ordinary, T: '高速旅客列车', K: '高速旅客列车', D: '动集旅客列车', S: '市郊（域）旅客列车' },
};

export function trainCategory(trainNumber, startDate) {
  return categories[resolveTrainNaming(startDate)]?.[trainNumber?.[0]] ?? null;
}
