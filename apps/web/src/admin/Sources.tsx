import { useState, type FormEvent } from 'react'
import { ChevronDown, ChevronUp, Database, ListOrdered } from 'lucide-react'
import type { AdminOverview, SourcePolicy } from '@travel/domain'
import { Dialog, Notice, Spinner } from '../primitives'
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
  override: '已保存覆盖值',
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
          <p>将删除已保存的覆盖值，改用服务端环境变量。如果未配置环境变量，此数据源将缺少凭据。</p>
        ) : (
          <>
            <p>新凭据会在服务端加密保存，优先于环境变量使用。保存后无法在此查看。</p>
            <label className="field">
              新凭据
              <input name="credential" type="password" required autoComplete="off" spellCheck={false} />
            </label>
            {invalid && <Notice>请输入 1 至 512 个可见 ASCII 字符，凭据中不能包含空格。</Notice>}
          </>
        )}
        <div className="dialog-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="button primary">
            {restore ? '确认恢复' : '保存凭据'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export function Sources({ data, draft, busy, saving, onDraft, onSave }: SourcesProps) {
  const policy = draft ?? data.policy
  const [edit, setEdit] = useState<Edit>()
  function change(next: SourcePolicy) {
    onDraft(policyChanged(data.policy, next) ? next : undefined)
  }

  return (
    <div className="admin-sources">
      <section className="admin-section">
        <h2>
          <Database size={19} />
          数据源与凭据
        </h2>
        {data.remote ? (
          <p>数据源、查询顺序和凭据由远程网关管理，请在网关端调整。</p>
        ) : (
          <p>开关决定后续任务允许使用哪些来源。实际可用性请通过联网自检确认。</p>
        )}
        {!data.remote && !data.canSaveCredentials && (
          <Notice>请先在服务端设置 TRAVEL_CREDENTIAL_KEY，才能在此更新凭据。</Notice>
        )}
        <ul className="admin-providers">
          {data.providers.map((provider) => {
            const { id, label, description, credential, keySupported } = provider
            const trial = id === 'flyai' && credential === 'missing'
            const enabled = data.remote ? provider.enabled : !policy.disabled.includes(id)
            return (
              <li key={id}>
                <div>
                  <strong>{label}</strong>
                  <span className={credential === 'missing' && !trial ? 'admin-warning' : ''}>
                    {trial ? '试用模式' : credentials[credential]}
                  </span>
                  <p>{description}</p>
                </div>
                {!data.remote && keySupported && data.canSaveCredentials && (
                  <div className="admin-credentials">
                    <button
                      type="button"
                      disabled={busy || !!draft}
                      onClick={() => setEdit({ provider, restore: false })}
                      aria-label={label + ' 更新凭据'}
                    >
                      更新凭据
                    </button>
                    {credential === 'override' && (
                      <button
                        type="button"
                        disabled={busy || !!draft}
                        onClick={() => setEdit({ provider, restore: true })}
                        aria-label={label + ' 恢复环境值'}
                      >
                        恢复环境值
                      </button>
                    )}
                  </div>
                )}
                {!data.remote && (
                  <button
                    type="button"
                    className="admin-switch"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={label}
                    disabled={busy}
                    onClick={() => change(toggleSource(policy, id))}
                  >
                    {enabled ? '允许' : '停用'}
                    <span />
                  </button>
                )}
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
          <p>点击箭头调整各类查询的优先顺序。已关闭的数据源会被跳过，重新开启后沿用原顺序。</p>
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
                            {disabled && '（已关闭）'}
                          </span>
                          <button
                            className="icon-button"
                            type="button"
                            aria-label={label + ' 上移' + source}
                            disabled={busy || i === 0}
                            onClick={() => change(moveSource(policy, key, i, -1))}
                          >
                            <ChevronUp size={18} />
                          </button>
                          <button
                            className="icon-button"
                            type="button"
                            aria-label={label + ' 下移' + source}
                            disabled={busy || i === order.length - 1}
                            onClick={() => change(moveSource(policy, key, i, 1))}
                          >
                            <ChevronDown size={18} />
                          </button>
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
          <span>有未保存的更改。请先保存或撤销，再执行其他操作。</span>
          <button disabled={busy} type="button" className="button secondary" onClick={() => onDraft()}>
            撤销更改
          </button>
          <button disabled={busy} type="button" className="button primary" onClick={() => onSave()}>
            {saving && <Spinner />}保存设置
          </button>
        </div>
      )}
      {edit && <CredentialDialog edit={edit} onClose={() => setEdit(undefined)} onSave={onSave} />}
    </div>
  )
}
