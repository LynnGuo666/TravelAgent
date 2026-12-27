import { Button } from '@heroui/react'
import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { compareRevisions, type Page } from '@travel/domain'
import { TravelApiError, type TravelClient, type Snapshot } from '@travel/sdk'
import { Dialog, Notice, Spinner } from './primitives'
import { RevisionCosts } from './RevisionCosts'
import { errorMessage } from './client'

const verbs = { added: '新增', removed: '移除', moved: '调序', changed: '修改' }
type Props = {
  api: TravelClient
  id: string
  revision: number
  preview: Snapshot | null
  page: Page
  confirmed: boolean
  onView: (snapshot: Snapshot | null, block?: string) => void
  onHistory: () => void
  onClose: () => void
}

export function RevisionDialog({
  api,
  id,
  revision,
  preview,
  page,
  confirmed,
  onView,
  onHistory,
  onClose,
}: Props) {
  // Remounted on revision changes. Viewing an older version compares that exact
  // snapshot against the current one, never against a generated chat summary.
  const [before, setBefore] = useState(preview)
  const [error, setError] = useState('')
  useEffect(() => {
    if (preview) return
    const controller = new AbortController()
    api
      .getVersion(id, revision - 1, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setBefore(data)
      })
      .catch((reason) => {
        if (controller.signal.aborted) return
        setError(
          reason instanceof TravelApiError && reason.status === 404
            ? '找不到上一版。可以从历史版本选择其他记录对照。'
            : errorMessage(reason),
        )
      })
    return () => controller.abort()
  }, [api, id, preview, revision])

  const changes = useMemo(
    () => (before ? compareRevisions(before, { page, confirmed }) : []),
    [before, page, confirmed],
  )

  return (
    <Dialog title="版本对照" drawer onClose={onClose}>
      {error && (
        <Notice>
          {error}
          <button type="button" onClick={onHistory}>
            历史版本
          </button>
        </Notice>
      )}
      {!before && !error && <Spinner />}
      {before && (
        <>
          <div className="revision-pair">
            <span>V{before.version.revision}</span>
            <ArrowRight size={16} aria-label="变为" />
            <strong>V{revision} · 当前</strong>
          </div>
          <RevisionCosts before={before.page} after={page} />
          {changes.length ? (
            <ul className="revision-diff" aria-label="行程改动">
              {changes.map(({ blockId, label, kind, detail }, index) => {
                const target = kind === 'removed' ? before : null
                const link = blockId && (target?.page ?? page).blocks.some((b) => b.id === blockId)
                const body = (
                  <>
                    <small data-kind={kind}>{verbs[kind]}</small>
                    <span>
                      <strong>{label}</strong>
                      {detail && <span>{detail}</span>}
                    </span>
                    {link && <ChevronRight size={16} aria-hidden />}
                  </>
                )
                return (
                  <li key={index}>
                    {link ? (
                      <button
                        type="button"
                        onClick={() => onView(target, blockId)}
                        aria-label={'在 V' + (target?.version.revision ?? revision) + ' 查看' + label}
                      >
                        {body}
                      </button>
                    ) : (
                      <div>{body}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p>两个版本的行程内容和确认状态相同。</p>
          )}
          <div className="revision-actions">
            <Button
              variant="bordered"
              color="primary"
              className="button secondary"
              type="button"
              onPress={() => onView(before)}
            >
              查看 V{before.version.revision}
            </Button>
            <Button color="primary" className="button primary" type="button" onPress={() => onView(null)}>
              查看当前版本
            </Button>
          </div>
        </>
      )}
    </Dialog>
  )
}
