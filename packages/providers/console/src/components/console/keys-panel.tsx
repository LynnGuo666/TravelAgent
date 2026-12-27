import { useCallback, useEffect, useState } from 'react';
import { RefreshCwIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { dateTimeText, getKeys, type KeyInfo } from '@/lib/api';

const MODE: Record<KeyInfo['mode'], { label: string; variant: 'success' | 'warning' | 'outline' | 'secondary' }> = {
  key: { label: '已配置', variant: 'success' },
  trial: { label: '试用模式', variant: 'warning' },
  missing: { label: '未配置', variant: 'outline' },
  keyless: { label: '无需 Key', variant: 'secondary' },
};

function ProcessCell({ info }: { info: KeyInfo }) {
  const usage = info.usage;
  if (!usage || !usage.calls) return <span className="text-xs text-muted-foreground">0 次</span>;
  return (
    <div className="flex flex-col gap-0.5 text-xs">
      <span className="font-medium">{usage.calls.toLocaleString()} 次</span>
      <span className="text-muted-foreground">{usage.ok} 成功 / {usage.failed} 失败</span>
      <span className="text-muted-foreground">平均 {usage.avgMs ?? '—'} ms</span>
      {usage.lastError ? (
        <span className="max-w-52 truncate text-destructive" title={usage.lastError}>上次：{usage.lastError}</span>
      ) : null}
    </div>
  );
}

function MonthlyCell({ info }: { info: KeyInfo }) {
  const monthly = info.usage?.month;
  const calls = monthly?.calls ?? 0;
  const limit = info.limit?.monthly ?? null;
  const noLimit = !limit && /无额度限制/.test(info.limit?.note || '');
  const percent = limit ? Math.min(100, Math.round((calls / limit) * 100)) : null;
  return (
    <div className="flex flex-col gap-1 text-xs">
      <span className="font-medium">
        {noLimit ? `${calls.toLocaleString()} 次` : `${calls.toLocaleString()} / ${limit ? limit.toLocaleString() : '未配置'}`}
      </span>
      {noLimit ? (
        <Badge variant="secondary">无限制</Badge>
      ) : percent !== null ? (
        <div className="h-1.5 w-28 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
        </div>
      ) : null}
      <span className="max-w-56 text-muted-foreground">{info.limit?.note}</span>
      {info.limit?.enforce ? <Badge variant="warning">超限拒绝</Badge> : null}
    </div>
  );
}

export function KeysPanel() {
  const [data, setData] = useState<{ providers: KeyInfo[]; note: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await getKeys());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Key 状态与内部调用量</CardTitle>
          <CardDescription>本进程 / 本月计数；月上限和拦截开关来自 config.yml。</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          {loading ? <Spinner /> : <RefreshCwIcon data-icon="inline-start" />}
          刷新
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>读取失败</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {!data && loading ? <Skeleton className="h-48 w-full" /> : null}
        {data ? (
          <>
            <Alert>
              <AlertTitle>关于统计</AlertTitle>
              <AlertDescription>{data.note}</AlertDescription>
            </Alert>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>供应商</TableHead>
                  <TableHead>Key</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>本进程</TableHead>
                  <TableHead>本月 / 上限</TableHead>
                  <TableHead>说明</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.providers.map(info => {
                  const mode = info.provider === 'mapkit' && !info.available
                    ? { label: '未构建', variant: 'outline' as const }
                    : MODE[info.mode] || MODE.missing;
                  return (
                    <TableRow key={info.provider}>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-sm font-medium">{info.label}</span>
                          <span className="text-xs text-muted-foreground">{info.env || '无需 Key'}</span>
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{info.masked || '—'}</TableCell>
                      <TableCell>
                        <Badge variant={mode.variant}>{mode.label}</Badge>
                      </TableCell>
                      <TableCell>
                        <ProcessCell info={info} />
                      </TableCell>
                      <TableCell>
                        <MonthlyCell info={info} />
                      </TableCell>
                      <TableCell>
                        <div className="flex max-w-56 flex-col gap-0.5 text-xs text-muted-foreground">
                          <span>{info.quota.reason}</span>
                          {info.usage?.month?.lastAt ? <span>最近 {dateTimeText(info.usage.month.lastAt)}</span> : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
