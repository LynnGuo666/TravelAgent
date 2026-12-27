import { MoonIcon, RefreshCwIcon, SunIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { dateTimeText } from '@/lib/api';

export function HealthHeader({
  health,
  error,
  loading,
  onRefresh,
  dark,
  onToggleDark,
}: {
  health: any;
  error: string | null;
  loading: boolean;
  onRefresh: () => void;
  dark: boolean;
  onToggleDark: () => void;
}) {
  return (
    <header className="flex flex-col gap-4 border-b pb-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">旅笺 · 数据调试台</h1>
            <Badge variant="secondary">MCP</Badge>
          </div>
          <p className="text-sm text-muted-foreground">检查供应商状态、查询耗时与报价依据。</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={loading}>
            {loading ? <Spinner /> : <RefreshCwIcon data-icon="inline-start" />}
            刷新状态
          </Button>
          <Button variant="outline" size="icon" onClick={onToggleDark} aria-label="切换主题">
            {dark ? <SunIcon /> : <MoonIcon />}
          </Button>
        </div>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>{error === 'HTTP 401' ? '请提供有效的网关访问令牌' : '状态读取失败'}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : health ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
          <Badge variant="outline">v{health.version}</Badge>
          {health.revision ? <Badge variant="outline">{health.revision}</Badge> : null}
          <span>pid {health.pid}</span>
          <span>uptime {health.uptimeSeconds}s</span>
          <span>started {dateTimeText(health.startedAt)}</span>
          <span>tools {health.tools}</span>
        </div>
      ) : (
        <div className="flex gap-2">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-5 w-24" />
        </div>
      )}
    </header>
  );
}
