export type TrainNaming = 'legacy' | 'transition' | 'next';

export { TRAIN_NAMING_CUTOVERS, resolveTrainNaming } from '../../../server/train-naming.mjs';

export const TRAIN_NAMING_LABEL: Record<TrainNaming, string> = {
  legacy: '旧规则',
  transition: '过渡期',
  next: '2026 新规',
};

export const TRAIN_NAMING_HINT: Record<TrainNaming, string> = {
  legacy: '2026 年 11 月 25 日前：G/C 高铁城际、D 动车、Z 直达、T 特快、K 快速。',
  transition: '普速已在 11 月 25 日切换，动车组于 12 月 28 日切换。',
  next: 'G、T、K 为高速旅客列车，D 为动集，C 为城际，S 为市域，Z、N、V 为普速，Y 为旅游。',
};

export const TRAIN_NAMING_NOTE = '根据 12306 公告按出发日期判断，可手动覆盖筛选规则。';

type TrainFlag = { value: string; label: string; hint: string };

const LEGACY_FLAGS: TrainFlag[] = [
  { value: 'G', label: 'G', hint: '高铁/城际（含 C 字头）' },
  { value: 'C', label: 'C', hint: '城际（按 C 字头单独筛）' },
  { value: 'D', label: 'D', hint: '动车' },
  { value: 'Z', label: 'Z', hint: '直达特快' },
  { value: 'T', label: 'T', hint: '特快' },
  { value: 'K', label: 'K', hint: '快速' },
  { value: 'O', label: 'O', hint: '其他（非 G/C/D/Z/T/K）' },
  { value: 'F', label: 'F', hint: '复兴号（按车型标识，需 12306 数据）' },
  { value: 'S', label: 'S', hint: '智能动车组（按车型标识，需 12306 数据）' },
];

const ORDINARY: TrainFlag[] = [
  { value: 'Z', label: 'Z', hint: '普速旅客列车' },
  { value: 'N', label: 'N', hint: '普速旅客列车' },
  { value: 'V', label: 'V', hint: '普速旅客列车' },
  { value: 'Y', label: 'Y', hint: '普速旅游列车' },
];
const NEXT_FLAGS: TrainFlag[] = [
  { value: 'G', label: 'G', hint: '高速旅客列车' },
  { value: 'T', label: 'T', hint: '高速旅客列车' },
  { value: 'K', label: 'K', hint: '高速旅客列车' },
  { value: 'D', label: 'D', hint: '动集旅客列车' },
  { value: 'C', label: 'C', hint: '城际旅客列车' },
  { value: 'S', label: 'S', hint: '市郊（域）旅客列车' },
  ...ORDINARY,
];

const TRANSITION_FLAGS: TrainFlag[] = [
  ...LEGACY_FLAGS.filter(flag => ['G', 'C', 'D', 'F', 'S'].includes(flag.value)),
  ...ORDINARY,
];

export const TRAIN_FLAGS: Record<TrainNaming, TrainFlag[]> = {
  legacy: LEGACY_FLAGS,
  transition: TRANSITION_FLAGS,
  next: NEXT_FLAGS,
};
