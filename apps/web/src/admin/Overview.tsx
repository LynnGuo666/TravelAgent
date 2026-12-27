import type { AdminOverview, TaskStatus } from '@travel/domain'
import { useState } from 'react'
import { Button, Checkbox } from '@heroui/react'
import { Activity, ArrowRight, Clock3, ScanSearch } from 'lucide-react'
import { formatTime } from '../utils'
import type { Diagnosis } from './api'

const tasks: Record<TaskStatus, string> = {
  completed: '已完成',
  failed: '失败',
  queued: '排队中',
  running: '执行中',
  cancelled: '已取消',
  needs_input: '等待补充',
}
const toolNames: Record<string, string> = {
  travel_trip_discover: 'Trip.com 工具发现',
  travel_trip_search: 'Trip.com 查询',
  travel_search_transport: '车次与航班',
  travel_search_stays: '住宿报价',
  travel_search_attractions: '景点门票',
  travel_search_places: '地点搜索',
  travel_map_geocode: '地图定位',
  travel_map_reverse_geocode: '地址核对',
  travel_map_search_places: '附近地点',
  travel_map_directions: '路线规划',
}

export function Overview({ data }: { data: AdminOverview }) {
  const { stats, recent, usage, period } = data
  const numbers = [
    ['全部行程', stats.trips],
    ['排队中', stats.queued],
    ['执行中', stats.running],
    ['已完成', stats.completed],
    ['失败', stats.failed],
  ] as const
  const peak = Math.max(1, ...usage.map(({ calls }) => calls))

  return (
    <>
      <dl className="admin-numbers" aria-label="全部行程与任务">
        {numbers.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value.toLocaleString('zh-CN')}</dd>
          </div>
        ))}
      </dl>
      <div className="admin-overview">
        <section className="admin-section">
          <h2>
            <Activity size={19} />
            本月工具调用 <small>{period}</small>
          </h2>
          <p>北京时间，含自检和多来源查询。费用以供应商账单为准。</p>
          {!usage.length ? (
            <p className="admin-empty">本月还没有调用记录</p>
          ) : (
            <table className="admin-usage">
              <thead>
                <tr>
                  <th scope="col">工具</th>
                  <th scope="col">调用</th>
                  <th scope="col">失败</th>
                </tr>
              </thead>
              <tbody>
                {usage.map(({ tool, calls, errors }) => (
                  <tr key={tool}>
                    <th scope="row" title={tool}>
                      {toolNames[tool] ?? tool}
                      <span aria-hidden="true">
                        <i style={{ width: (calls / peak) * 100 + '%' }} />
                      </span>
                    </th>
                    <td>{calls.toLocaleString('zh-CN')}</td>
                    <td className={errors ? 'admin-warning' : ''}>{errors.toLocaleString('zh-CN')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="admin-section">
          <h2>
            <Clock3 size={19} />
            最近任务
          </h2>
          {!recent.length ? (
            <p className="admin-empty">暂无任务</p>
          ) : (
            <ul className="admin-activity">
              {recent.map(({ status, updatedAt }, index) => (
                <li key={index} data-status={status}>
                  {tasks[status]}
                  <time dateTime={updatedAt}>{formatTime(updatedAt)}</time>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}

type CheckProps = {
  report?: Diagnosis
  running: boolean
  disabled: boolean
  onRun: (extended: boolean) => void
}

function Report({ report }: { report: Diagnosis }) {
  // The API shares its text report with the CLI. Keep unknown lines readable if its format changes.
  const checks = report.lines.flatMap((line) => {
    const match = /^(.+?)　\[([^\]]+)\] (.+)$/.exec(line)
    return match ? [{ name: match[1], status: match[2], detail: match[3] }] : []
  })
  const count = checks.filter(({ status }) => status === '有数据').length
  return (
    <>
      <h3 className={report.ok ? '' : 'admin-warning'}>
        {checks.length && !!count === report.ok
          ? `${count} / ${checks.length} 项有数据`
          : report.ok
            ? '有样例返回数据'
            : '暂无可用数据'}
      </h3>
      {!!checks.length && (
        <ul className="admin-report">
          {checks.map(({ name, status, detail }) => (
            <li key={name} data-status={status}>
              <strong>{name}</strong>
              <span>{status}</span>
              <small>{detail}</small>
            </li>
          ))}
        </ul>
      )}
      {checks.length ? (
        <details className="admin-log">
          <summary>样例、配置与完整报告</summary>
          <p>{report.lines.join('\n')}</p>
        </details>
      ) : (
        <p>{report.lines.join('\n')}</p>
      )}
    </>
  )
}

export function Diagnostics({ report, running, disabled, onRun }: CheckProps) {
  const [extended, setExtended] = useState(false)
  return (
    <section className="admin-section">
      <h2>
        <ScanSearch size={19} />
        数据源自检
      </h2>
      <p>公开样例可能消耗供应商额度。最长 45 秒，不调用 Duffel。</p>
      <div className="admin-probes">
        <Checkbox
          classNames={{ base: 'admin-extended' }}
          isDisabled={disabled}
          isSelected={extended}
          onValueChange={setExtended}
        >
          扩展自检
          <small>加查税费、遮价、门票日期、地点和步行路线</small>
        </Checkbox>
        <Button
          type="button"
          color="primary"
          isDisabled={disabled}
          isLoading={running}
          onPress={() => onRun(extended)}
          endContent={!running && <ArrowRight size={16} />}
        >
          {running ? '正在查询数据源' : '开始联网自检'}
        </Button>
      </div>
      <div aria-live="polite" aria-busy={running}>
        {report && <Report report={report} />}
      </div>
    </section>
  )
}
