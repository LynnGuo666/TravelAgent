type TrainNaming = 'legacy' | 'transition' | 'next'
export const TRAIN_NAMING_CUTOVERS: { regular: string; emu: string }
export function resolveTrainNaming(date: string, override?: 'auto' | TrainNaming): TrainNaming
export function trainCategory(trainNumber: string, startDate: string): string | null
