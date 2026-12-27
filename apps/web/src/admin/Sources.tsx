import { useId, useState, type FormEvent } from 'react'
import { Button, Input, Switch } from '@heroui/react'
import { ChevronDown, ChevronUp, Database, ListOrdered, Pencil, RotateCcw } from 'lucide-react'
import type { AdminOverview, SourcePolicy } from '@travel/domain'
import { Dialog, Notice } from '../primitives'
import type { CredentialChanges } from './api'

type Priority = keyof SourcePolicy['priorities']
type Provider = AdminOverview['providers'][number]
type Edit = { provider: Provider; restore: boolean }
type SourcesProps = {
  data: AdminOverview
  draft?: SourcePolicy
  busy: boolean
  saving: boolean
  onDraft: (policy?: SourcePolicy) => void
  onSave: (credentials?: CredentialChanges) => void
}

const credentials: Record<Provider['credential'], string> = {
  environment: '环境变量',
  override: '已覆盖',
  missing: '缺少凭据',
  none: '无需凭据',
  remote: '远程管理',
}
const priorities = [
  ['trains', '火车'],
  ['flights', '航班'],
  ['attractions', '景点门票'],
  ['map', '地图'],
] as const

export function moveSource(policy: SourcePolicy, key: Priority, index: number, offset: 1 | -1): SourcePolicy {
  const order = [...policy.priorities[key]]
  const target = index + offset
  if (!order[index] || !order[target]) return policy
  const [id] = order.splice(index, 1)
  order.splice(target, 0, id)
  return { ...policy, priorities: { ...policy.priorities, [key]: order } }
}

export function toggleSource(policy: SourcePolicy, id: string): SourcePolicy {
  const disabled = policy.disabled.includes(id)
    ? policy.disabled.filter((entry) => entry !== id)
    : [...policy.disabled, id]
  return { ...policy, disabled }
}

export function policyChanged(initial: SourcePolicy, next: SourcePolicy) {
  return (
    initial.disabled.length !== next.disabled.length ||
    initial.disabled.some((id) => !next.disabled.includes(id)) ||
    priorities.some(([key]) => initial.priorities[key].some((id, i) => next.priorities[key][i] !== id))
  )
}

function CredentialDialog({
  edit,
  onClose,
  onSave,
}: {
  edit: Edit
  onClose: () => void
  onSave: (credentials: CredentialChanges) => void
}) {
  const { provider, restore } = edit
  const [invalid, setInvalid] = useState(false)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const value = restore ? null : String(new FormData(form).get('credential') ?? '').trim()
    form.reset()
    if (value !== null && !/^[!-~]{1,512}$/.test(value)) {
      setInvalid(true)
      return
    }
    onSave({ [provider.id]: value })
    onClose()
  }

  return (
    <Dialog title={provider.label + (restore ? ' · 恢复环境值' : ' · 更新凭据')} onClose={onClose}>
      <form autoComplete="off" onSubmit={submit}>
        {restore ? (
          <p>将删除覆盖值。若服务端未配置环境变量，{provider.label} 将缺少凭据。</p>
        ) : (
          <>
            <p>服务端加密保存，优先于环境变量。保存后不可查看。</p>
            <Input
              label="新凭据"
              name="credential"
              type="password"
              isRequired
              color="primary"
              variant="bordered"
              autoComplete="off"
              spellCheck="false"
              classNames={{ input: 'text-base' }}
              isInvalid={invalid || undefined}
              errorMessage={invalid ? '仅限 1 至 512 个可见 ASCII 字符，不含空格。' : undefined}
              onValueChange={() => setInvalid(false)}
            />
          </>
        )}
        <div className="dialog-actions">
          <Button type="button" variant="light" color="primary" onPress={onClose}>
            取消
          </Button>
          <Button type="submit" color="primary">
            {restore ? '确认恢复' : '保存凭据'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function Sources({ data, draft, busy, saving, onDraft, onSave }: SourcesProps) {
  const policy = draft ?? data.policy
  const [edit, setEdit] = useState<Edit>()
  const [explain, setExplain] = useState(false)
  const listId = useId()
  function change(next: SourcePolicy) {
    onDraft(policyChanged(data.policy, next) ? next : undefined)
  }

  return (
    <div className="admin-sources">
      <section className="admin-section">
        <div className="admin-provider-header">
          <h2>
            <Database size={19} />
            数据源与凭据
          </h2>
          <Button
            size="sm"
            color="primary"
            variant="light"
            aria-controls={listId}
            aria-expanded={explain}
            onPress={() => setExplain(!explain)}
            endContent={explain ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          >
            {explain ? '收起说明' : '查看说明'}
          </Button>
        </div>
        {data.remote ? (
          <p>来源、顺序和凭据由远程网关管理。</p>
        ) : (
          <p>设置对后续任务生效。可用性见「联网自检」。</p>
        )}
        {!data.remote && !data.canSaveCredentials && (
          <Notice>更新凭据需先配置 TRAVEL_CREDENTIAL_KEY。</Notice>
        )}
        <ul className="admin-providers" id={listId}>
          {data.providers.map((provider) => {
            const { id, label, description, credential, keySupported } = provider
            const trial = id === 'flyai' && credential === 'missing'
            const state = trial ? '试用模式' : credentials[credential]
            const warning = credential === 'missing' && !trial
            const enabled = data.remote ? provider.enabled : !policy.disabled.includes(id)
            const labelId = listId + '-' + id
            return (
              <li key={id}>
                <strong id={labelId}>{label}</strong>
                {!data.remote && keySupported && data.canSaveCredentials ? (
                  <div className="admin-credentials">
                    <Button
                      type="button"
                      size="sm"
                      variant="light"
                      color={warning ? 'warning' : 'primary'}
                      className={warning ? 'admin-warning' : undefined}
                      isDisabled={busy || !!draft}
                      onPress={() => setEdit({ provider, restore: false })}
                      title="更新凭据"
                      aria-label={label + ' 更新凭据'}
                      aria-describedby={labelId + '-state'}
                      endContent={<Pencil size={13} />}
                    >
                      <span id={labelId + '-state'}>{state}</span>
                    </Button>
                    {credential === 'override' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="light"
                        color="primary"
                        isIconOnly
                        isDisabled={busy || !!draft}
                        onPress={() => setEdit({ provider, restore: true })}
                        title="恢复环境值"
                        aria-label={label + ' 恢复环境值'}
                      >
                        <RotateCcw size={16} />
                      </Button>
                    )}
                  </div>
                ) : (
                  !data.remote && <span className={warning ? 'admin-warning' : ''}>{state}</span>
                )}
                {!data.remote && (
                  <Switch
                    aria-labelledby={labelId}
                    isSelected={enabled}
                    isDisabled={busy}
                    classNames={{ wrapper: 'm-0', hiddenInput: 'start-0' }}
                    onValueChange={(next) => {
                      if (next !== enabled) change(toggleSource(policy, id))
                    }}
                  />
                )}
                {(explain || id === 'duffel') && <p>{description}</p>}
              </li>
            )
          })}
        </ul>
      </section>

      {!data.remote && (
        <section className="admin-section">
          <h2>
            <ListOrdered size={19} />
            查询优先级
          </h2>
          <p>优先使用靠前的来源，跳过停用项。</p>
          <div className="admin-priorities">
            {priorities.map(([key, label]) => {
              const order = policy.priorities[key]
              return (
                <section key={key}>
                  <h3>{label}</h3>
                  <ol>
                    {order.map((id, i) => {
                      const source = data.providers.find((item) => item.id === id)?.label ?? id
                      const disabled = policy.disabled.includes(id)
                      return (
                        <li key={id}>
                          <span className={disabled ? 'admin-dim' : ''}>
                            {source}
                            {disabled && '（停用）'}
                          </span>
                          <Button
                            type="button"
                            color="primary"
                            variant="light"
                            isIconOnly
                            aria-label={label + ' 上移' + source}
                            isDisabled={busy || i === 0}
                            onPress={() => change(moveSource(policy, key, i, -1))}
                          >
                            <ChevronUp size={18} />
                          </Button>
                          <Button
                            type="button"
                            color="primary"
                            variant="light"
                            isIconOnly
                            aria-label={label + ' 下移' + source}
                            isDisabled={busy || i === order.length - 1}
                            onPress={() => change(moveSource(policy, key, i, 1))}
                          >
                            <ChevronDown size={18} />
                          </Button>
                        </li>
                      )
                    })}
                  </ol>
                </section>
              )
            })}
          </div>
        </section>
      )}

      {draft && (
        <div className="admin-save">
          <span>更改尚未保存</span>
          <Button isDisabled={busy} type="button" variant="light" color="primary" onPress={() => onDraft()}>
            撤销更改
          </Button>
          <Button isDisabled={busy} isLoading={saving} type="button" color="primary" onPress={() => onSave()}>
            保存设置
          </Button>
        </div>
      )}
      {edit && <CredentialDialog edit={edit} onClose={() => setEdit(undefined)} onSave={onSave} />}
    </div>
  )
}
