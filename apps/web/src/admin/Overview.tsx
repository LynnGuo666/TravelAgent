import type { AdminOverview, TaskStatus } from '@travel/domain'
import { useState } from 'react'
import { Activity, ArrowRight, Clock3, ScanSearch } from 'lucide-react'
import { Spinner } from '../primitives'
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
          <p>按北京时间统计，包含联网自检。一次调用可能查询多个来源，计费以供应商账单为准。</p>
          {!usage.length ? (
            <p className="admin-empty">本月还没有调用记录</p>
          ) : (
            <table className="admin-usage">
              <thead>
                <tr>
                  <th scope="col">工具</th>
                  <th scope="col">调用次数</th>
                  <th scope="col">其中失败</th>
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
          <p>只显示任务状态和更新时间。</p>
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

export function Diagnostics({ report, running, disabled, onRun }: CheckProps) {
  const [extended, setExtended] = useState(false)
  return (
    <section className="admin-section">
      <h2>
        <ScanSearch size={19} />
        数据源联网自检
      </h2>
      <p>
        用公开样例检查铁路、酒店、地点、地图和 Trip.com 工具，可能消耗供应商额度。最多等待 45 秒，不调用付费的
        Duffel。
      </p>
      <label className="admin-extended">
        <input
          type="checkbox"
          disabled={disabled}
          checked={extended}
          onChange={(e) => setExtended(e.target.checked)}
        />
        <span>
          扩展自检<small>额外核对航班税费、火车遮价、景区门票日期、地点搜索与步行路线。</small>
        </span>
      </label>
      <button type="button" className="button primary" disabled={disabled} onClick={() => onRun(extended)}>
        {running ? (
          <>
            <Spinner />
            正在查询数据源
          </>
        ) : (
          <>
            开始联网自检 <ArrowRight size={16} />
          </>
        )}
      </button>
      <div aria-live="polite" aria-busy={running}>
        {report && (
          <>
            <h3 className={report.ok ? '' : 'admin-warning'}>
              {report.ok ? '部分或全部样例返回了数据' : '本次样例均未返回可用数据'}
            </h3>
            <ul className="admin-report">
              {report.lines.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}
