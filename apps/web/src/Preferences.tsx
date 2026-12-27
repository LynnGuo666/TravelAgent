import { Button } from '@heroui/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Minus, Plus } from 'lucide-react'
import { client, errorMessage } from './client'
import { Dialog, Notice, Spinner } from './primitives'
import { localDate } from './utils'

export type Details = {
  travellers?: number
  budget?: number
  startDate?: string
  endDate?: string
}

const titles = {
  dates: '旅行日期',
  travellers: '出行人数',
  budget: '旅行总预算',
} as const
export type Setting = keyof typeof titles

function Counter({ value, onUpdate }: { value: number; onUpdate: (n: number) => void }) {
  return (
    <div className="counter">
      <Button
        isIconOnly
        radius="full"
        variant="light"
        color="primary"
        className="icon-button"
        type="button"
        onPress={() => onUpdate(value - 1)}
        isDisabled={value <= 1}
        aria-label="减少一人"
      >
        <Minus size={18} />
      </Button>
      <output aria-live="polite">{value} 人</output>
      <Button
        isIconOnly
        radius="full"
        variant="light"
        color="primary"
        className="icon-button"
        type="button"
        onPress={() => onUpdate(value + 1)}
        isDisabled={value >= 100}
        aria-label="增加一人"
      >
        <Plus size={18} />
      </Button>
    </div>
  )
}

export function EditDetail({
  setting,
  details,
  onClose,
  onSave,
}: {
  setting: Setting
  details: Details
  onClose: () => void
  onSave: (details: Details) => void
}) {
  const [travellers, setTravellers] = useState(details.travellers ?? 2)
  const [start, setStart] = useState(details.startDate || '')
  const [end, setEnd] = useState(details.endDate || '')
  const [budget, setBudget] = useState(details.budget?.toString() || '')

  function save(clear: boolean) {
    if (setting === 'travellers') onSave({ ...details, travellers: clear ? undefined : travellers })
    if (setting === 'dates')
      onSave({
        ...details,
        startDate: clear ? undefined : start,
        endDate: clear ? undefined : end || undefined,
      })
    if (setting === 'budget') onSave({ ...details, budget: clear ? undefined : Number(budget) })
    onClose()
  }

  return (
    <Dialog title={titles[setting]} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          save(false)
        }}
      >
        {setting === 'dates' && (
          <div className="date-fields">
            <label className="field">
              出发日期
              <input
                type="date"
                required
                min={localDate()}
                value={start}
                onChange={(event) => {
                  setStart(event.target.value)
                  if (event.target.value > end) setEnd('')
                }}
              />
            </label>
            <label className="field">
              返程日期（选填）
              <input
                type="date"
                min={start || localDate()}
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            </label>
          </div>
        )}
        {setting === 'travellers' && <Counter value={travellers} onUpdate={setTravellers} />}
        {setting === 'budget' && (
          <>
            <label className="field">
              全部旅客合计（人民币）
              <input
                type="number"
                inputMode="numeric"
                min="1"
                max="1000000000"
                required
                value={budget}
                placeholder="填写预算上限"
                onChange={(event) => setBudget(event.target.value)}
              />
            </label>
            <div className="inline-options">
              {[2000, 5000, 10000, 20000].map((n) => (
                <Button
                  variant="light"
                  color="primary"
                  type="button"
                  key={n}
                  aria-pressed={budget === String(n)}
                  onPress={() => setBudget(String(n))}
                >
                  ¥{n.toLocaleString('zh-CN')}
                </Button>
              ))}
            </div>
          </>
        )}
        <div className="dialog-actions">
          <Button variant="light" color="primary" type="button" className="button" onPress={() => save(true)}>
            清除
          </Button>
          <Button color="primary" type="submit" className="button primary">
            确定
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function stringValue(input: unknown) {
  return typeof input === 'string' ? input : ''
}

export function Preferences({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [previous, setPrevious] = useState<Record<string, unknown>>()
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [pace, setPace] = useState('')
  const form = useRef<HTMLFormElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    client
      .getPreferences({ signal: controller.signal })
      .then(({ preferences }) => {
        if (controller.signal.aborted) return
        setPrevious(preferences)
        setPace(stringValue(preferences.pace))
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorMessage(error))
      })
    return () => controller.abort()
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!form.current || !previous || submitting) return
    const fields = new FormData(form.current)
    const next: Record<string, unknown> = { ...previous, pace }
    for (const [name, value] of fields) {
      const text = value.toString().trim()
      if (!text) delete next[name]
      else next[name] = name === 'travellers' || name === 'budget' ? Number(text) : text
    }
    if (!pace) delete next.pace
    setSubmitting(true)
    setError('')
    try {
      await client.setPreferences(next)
      onSaved()
      onClose()
    } catch (error) {
      setError(errorMessage(error))
      setSubmitting(false)
    }
  }

  return (
    <Dialog title="旅行偏好" drawer onClose={onClose} pending={submitting}>
      <p>新行程默认使用，单次要求优先。留空可清除。</p>
      {error && <Notice>{error}</Notice>}
      {!previous && !error && <Spinner />}
      {previous && (
        <form ref={form} onSubmit={submit} className="preferences">
          <label className="field">
            常住城市
            <input
              name="originCity"
              maxLength={80}
              defaultValue={stringValue(previous.originCity)}
              placeholder="通常从哪里出发？"
            />
          </label>
          <div className="date-fields">
            <label className="field">
              同行总人数
              <input
                name="travellers"
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                defaultValue={typeof previous.travellers === 'number' ? previous.travellers : ''}
                placeholder="不限"
              />
            </label>
            <label className="field">
              总预算（元）
              <input
                name="budget"
                type="number"
                inputMode="numeric"
                min={1}
                max={1e9}
                defaultValue={typeof previous.budget === 'number' ? previous.budget : ''}
                placeholder="不限"
              />
            </label>
          </div>
          <fieldset>
            <legend>行程节奏</legend>
            <div className="inline-options">
              {['轻松', '适中', '紧凑'].map((item) => (
                <Button
                  variant="light"
                  color="primary"
                  key={item}
                  type="button"
                  aria-pressed={pace === item}
                  onPress={() => setPace(item === pace ? '' : item)}
                >
                  {item}
                </Button>
              ))}
            </div>
          </fieldset>
          <label className="field">
            旅行兴趣
            <input
              name="interests"
              maxLength={300}
              defaultValue={stringValue(previous.interests)}
              placeholder="比如自然风光、博物馆、逛菜场"
            />
          </label>
          <label className="field">
            其他习惯
            <textarea
              name="notes"
              rows={4}
              maxLength={1000}
              defaultValue={stringValue(previous.notes)}
              placeholder="例如不坐红眼航班，住处想离地铁站近一点"
            />
          </label>
          <div className="dialog-actions">
            <Button
              variant="bordered"
              color="primary"
              className="button secondary"
              type="button"
              onPress={onClose}
              isDisabled={submitting}
            >
              取消
            </Button>
            <Button color="primary" className="button primary" type="submit" isDisabled={submitting}>
              {submitting && <Spinner />}保存偏好
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
