import { AlertCircleIcon, AlertTriangleIcon, TerminalIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { JsonDialog } from '@/components/console/json-dialog';
import { buildCurl, bytesText, durationText, legText, priceText, statusVariant, type CallResponse } from '@/lib/api';

export function ResultHeader({ result, title }: { result: CallResponse; title: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge variant={result.ok && result.json?.ok !== false ? 'success' : 'warning'}>{result.ok && result.json?.ok !== false ? '成功' : '未完成'}</Badge>
        <span>{title}</span>
        <span>{result.tookMs} ms</span>
        <span>{bytesText(result.responseBytes)}</span>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => navigator.clipboard.writeText(buildCurl(result.tool, result.args))}>
          <TerminalIcon data-icon="inline-start" />
          curl
        </Button>
        <JsonDialog title={`${result.tool} 原始返回`} value={result.json ?? result.text} label="响应 JSON" />
      </div>
    </div>
  );
}

export function Warnings({ warnings }: { warnings?: unknown }) {
  if (!Array.isArray(warnings) || !warnings.length) return null;
  return (
    <Alert variant="warning">
      <AlertTriangleIcon />
      <AlertTitle>查询有告警</AlertTitle>
      <AlertDescription>
        <ul className="list-inside list-disc">
          {warnings.map((warning, index) => (
            <li key={index}>{String(warning)}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

export function ErrorAlert({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <Alert variant="destructive">
      <AlertCircleIcon />
      <AlertTitle>调用失败</AlertTitle>
      <AlertDescription className="break-all">{message}</AlertDescription>
    </Alert>
  );
}

export function ProviderStatuses({ status, timings }: { status?: any; timings?: any }) {
  const entries = status && typeof status === 'object' ? Object.entries(status) : [];
  if (!entries.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {entries.map(([key, value]: [string, any]) => (
          <div key={key} className="flex items-center gap-2 rounded-md border px-2 py-1 text-xs">
            <Badge variant={statusVariant(value)}>{value?.label || key}</Badge>
            <span className="text-muted-foreground">{value?.result || (value?.configured ? '待查询' : '未配置')}</span>
          </div>
        ))}
      </div>
      {timings && typeof timings === 'object' ? (
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(timings).flatMap(([source, directions]: [string, any]) =>
            Object.entries(directions || {}).map(([direction, timing]: [string, any]) => (
              <Badge key={`${source}.${direction}`} variant="outline">
                {source} · {direction === 'outbound' ? '去' : '返'} · {timing?.elapsedMs ?? '—'}ms · {timing?.count ?? 0} 条
              </Badge>
            )),
          )}
        </div>
      ) : null}
    </div>
  );
}

export function EmptyResult({ title = '没有结果', description }: { title?: string; description?: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia>
          <AlertCircleIcon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description ?? '换个日期或放宽筛选条件再试。'}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function TransportTable({ offers }: { offers?: any[] }) {
  if (!Array.isArray(offers) || !offers.length) return <EmptyResult title="这一类没有报价" />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>时间</TableHead>
          <TableHead>起点 / 终点</TableHead>
          <TableHead>来源</TableHead>
          <TableHead>班次</TableHead>
          <TableHead>时长</TableHead>
          <TableHead>价格</TableHead>
          <TableHead>标记</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {offers.map((offer, index) => (
          <TableRow key={offer?.id || index}>
            <TableCell className="whitespace-nowrap text-xs">{legText(offer?.departureAt, offer?.arrivalAt)}</TableCell>
            <TableCell className="whitespace-nowrap text-xs">{offer?.origin} → {offer?.destination}</TableCell>
            <TableCell className="whitespace-nowrap text-xs">{offer?.sourceId || offer?.provider || '—'}</TableCell>
            <TableCell className="whitespace-nowrap text-xs font-medium">
              {offer?.trainNumber || offer?.flightNumber || '—'}
              <div className="text-muted-foreground">{offer?.trainCategory}</div>
              {Array.isArray(offer?.flightSegments) && offer.flightSegments.map((segment: any, i: number) =>
                segment?.operatingCarrier && <div key={i}>承运方 {segment.operatingCarrier}</div>
              )}
            </TableCell>
            <TableCell className="whitespace-nowrap text-xs">{durationText(offer?.durationMinutes)}</TableCell>
            <TableCell className="whitespace-nowrap text-xs">
              <span className="font-medium">{priceText(offer?.totalPrice, offer?.currency)}</span>
              {offer?.priceComplete === false ? (
                <Badge variant="warning" className="ml-1">
                  不完整
                </Badge>
              ) : null}
            </TableCell>
            <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
              {offer?.transfer ? '中转' : offer?.stops ? `${offer.stops} 转` : '直达'}
              {offer?.seatClass ? ` · ${offer.seatClass}` : ''}
            </TableCell>
            <TableCell>
              <JsonDialog title={`${offer?.trainNumber || offer?.flightNumber || '报价'} 原始结构`} value={offer} label="JSON" />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
