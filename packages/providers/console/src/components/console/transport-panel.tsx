import { useEffect, useState, type FormEvent } from 'react';
import { PlayIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyResult, ErrorAlert, ProviderStatuses, ResultHeader, TransportTable, Warnings } from '@/components/console/shared';
import { PriorityPicker } from '@/components/console/priority-picker';
import { MultiSelect } from '@/components/console/multi-select';
import { callTool, durationText, priceText, type CallResponse } from '@/lib/api';
import {
  TRAIN_FLAGS,
  TRAIN_NAMING_HINT,
  TRAIN_NAMING_LABEL,
  TRAIN_NAMING_NOTE,
  resolveTrainNaming,
} from '@/lib/train-naming';

const BUCKETS = [
  { key: 'outboundFlights', label: '去程航班' },
  { key: 'returnFlights', label: '返程航班' },
  { key: 'outboundTrains', label: '去程火车' },
  { key: 'returnTrains', label: '返程火车' },
] as const;

const FLIGHT_PROVIDERS = [
  { value: 'flyai', label: '飞猪' },
  { value: 'tuniu', label: '途牛' },
  { value: 'duffel', label: 'Duffel' },
];

const TRAIN_PROVIDERS = [
  { value: 'rail12306', label: '12306' },
  { value: 'flyai', label: '飞猪' },
  { value: 'tuniu', label: '途牛' },
];

import { isoDate } from '@/lib/api';


function SummaryCards({ summary }: { summary: any }) {
  if (!summary) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {BUCKETS.map(bucket => {
        const item = summary[bucket.key] || {};
        return (
          <Card key={bucket.key} className="gap-1 py-3">
            <CardHeader className="px-4">
              <CardTitle className="text-sm">{bucket.label}</CardTitle>
              <CardDescription>
                {item.count ?? 0} 条 · 完整价 {item.completeCount ?? 0} 条
              </CardDescription>
            </CardHeader>
            <CardContent className="px-4 text-xs text-muted-foreground">
              <div>最低完整价：{priceText(item.lowestCompletePrice, item.currency)}</div>
              <div>最短耗时：{durationText(item.shortestMinutes)}</div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export function TransportPanel() {
  const [form, setForm] = useState({
    originCity: '深圳',
    destination: '北京',
    startDate: isoDate(7),
    returnDate: '',
    oneWay: false,
    days: '3',
    flights: true,
    trains: true,
    trainFilterFlags: [] as string[],
    trainNaming: 'auto',
    earliestStartTime: '',
    latestStartTime: '',
    middleStation: '',
    includeTransfers: true,
    showWZ: false,
    sortBy: 'default',
    sortReverse: false,
    priorityFlights: [] as string[],
    priorityTrains: [] as string[],
  });
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CallResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<string>('outboundTrains');

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm(previous => ({ ...previous, [key]: value }));

  const naming = resolveTrainNaming(form.startDate, form.trainNaming as 'auto' | 'legacy' | 'transition' | 'next');

  useEffect(() => {
    if (!result?.json) return;
    const found = BUCKETS.find(bucket => result.json[bucket.key]?.length);
    if (found) setTab(found.key);
  }, [result]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    if (!form.originCity.trim() || !form.destination.trim() || !form.startDate) {
      setError('出发城市、目的地、出发日期必填');
      return;
    }
    if (!form.oneWay && !form.returnDate && !form.days) {
      setError('返程日期或天数至少填一个');
      return;
    }
    if (!form.flights && !form.trains) {
      setError('至少选择一种交通类型');
      return;
    }

    const args: Record<string, unknown> = {
      originCity: form.originCity.trim(),
      destination: form.destination.trim(),
      startDate: form.startDate,
    };
    if (form.oneWay) args.oneWay = true;
    else if (form.returnDate) args.returnDate = form.returnDate;
    else args.days = Number(form.days);

    const types = [form.flights ? 'flight' : null, form.trains ? 'train' : null].filter(Boolean) as string[];
    if (types.length < 2) args.travelTypes = types;
    if (form.trainFilterFlags.length) args.trainFilterFlags = form.trainFilterFlags.join('');
    if (form.trainNaming !== 'auto') args.trainNaming = form.trainNaming;
    if (form.earliestStartTime !== '') args.earliestStartTime = Number(form.earliestStartTime);
    if (form.latestStartTime !== '') args.latestStartTime = Number(form.latestStartTime);
    if (form.middleStation) args.middleStation = form.middleStation.trim();
    if (!form.includeTransfers) args.includeTransfers = false;
    if (form.showWZ) args.showWZ = true;
    if (form.sortBy !== 'default') args.sortBy = form.sortBy;
    if (form.sortReverse) args.sortReverse = true;

    const priorities: Record<string, string[]> = {};
    if (form.priorityFlights.length) priorities.flights = form.priorityFlights;
    if (form.priorityTrains.length) priorities.trains = form.priorityTrains;
    if (Object.keys(priorities).length) args.priorities = priorities;

    setPending(true);
    try {
      setResult(await callTool('travel_search_transport', args));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">      <Card className="h-fit">
        <CardHeader>
          <CardTitle>查询条件</CardTitle>
          <CardDescription>transport：去返程航班与火车，单源失败不阻断。</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <FieldGroup>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="origin">出发城市</FieldLabel>
                  <Input id="origin" value={form.originCity} onChange={event => set('originCity', event.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="destination">目的地</FieldLabel>
                  <Input id="destination" value={form.destination} onChange={event => set('destination', event.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="startDate">出发日期</FieldLabel>
                  <Input id="startDate" type="date" value={form.startDate} onChange={event => set('startDate', event.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="returnDate">返程日期</FieldLabel>
                  <Input id="returnDate" disabled={form.oneWay} type="date" value={form.returnDate} onChange={event => set('returnDate', event.target.value)} />
                  <label className="flex items-center gap-2 text-sm">
                    <Switch checked={form.oneWay} onCheckedChange={value => set('oneWay', value)} /> 只查单程
                  </label>
                </Field>
                <Field>
                  <FieldLabel htmlFor="days">天数</FieldLabel>
                  <Input id="days" disabled={form.oneWay} type="number" min={1} max={21} value={form.days} onChange={event => set('days', event.target.value)} />
                </Field>
                <Field>
                  <FieldLabel>交通类型</FieldLabel>
                  <div className="flex h-9 items-center gap-4 text-sm">
                    <label className="flex items-center gap-2 whitespace-nowrap">
                      <Switch checked={form.flights} onCheckedChange={value => set('flights', value)} />
                      航班
                    </label>
                    <label className="flex items-center gap-2 whitespace-nowrap">
                      <Switch checked={form.trains} onCheckedChange={value => set('trains', value)} />
                      火车
                    </label>
                  </div>
                  <FieldDescription>只选火车时不会请求航班来源。</FieldDescription>
                </Field>
              </div>

              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel>车次筛选</FieldLabel>
                  <Badge variant="outline">{TRAIN_NAMING_LABEL[naming]}</Badge>
                </div>
                <MultiSelect
                  testId="train-filter"
                  label="车次筛选（可多选）"
                  placeholder="全部车次"
                  options={TRAIN_FLAGS[naming]}
                  value={form.trainFilterFlags}
                  onChange={value => set('trainFilterFlags', value)}
                />
                <FieldDescription>{TRAIN_NAMING_HINT[naming]}</FieldDescription>
              </Field>

              <Field>
                <FieldLabel>命名规则</FieldLabel>
                <Select value={form.trainNaming} onValueChange={value => set('trainNaming', value)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="auto">自动（按出发日期）</SelectItem>
                      <SelectItem value="legacy">旧规则</SelectItem>
                      <SelectItem value="transition">过渡期</SelectItem>
                      <SelectItem value="next">2026 新规</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>
                  当前：{TRAIN_NAMING_LABEL[naming]}。{TRAIN_NAMING_NOTE}
                </FieldDescription>
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="earliestStartTime">最早出发（含）</FieldLabel>
                  <Input
                    id="earliestStartTime"
                    type="number"
                    min={0}
                    max={24}
                    placeholder="0"
                    value={form.earliestStartTime}
                    onChange={event => set('earliestStartTime', event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="latestStartTime">最迟出发（不含）</FieldLabel>
                  <Input
                    id="latestStartTime"
                    type="number"
                    min={0}
                    max={24}
                    placeholder="24"
                    value={form.latestStartTime}
                    onChange={event => set('latestStartTime', event.target.value)}
                  />
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="middleStation">12306 中转站</FieldLabel>
                  <Input
                    id="middleStation"
                    placeholder="如 武汉"
                    value={form.middleStation}
                    onChange={event => set('middleStation', event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel>中转与无座</FieldLabel>
                  <div className="flex flex-col gap-2 py-1 text-sm">
                    <label className="flex items-center gap-2 whitespace-nowrap">
                      <Switch checked={form.includeTransfers} onCheckedChange={value => set('includeTransfers', value)} />
                      查中转
                    </label>
                    <label className="flex items-center gap-2 whitespace-nowrap">
                      <Switch checked={form.showWZ} onCheckedChange={value => set('showWZ', value)} />
                      显示无座
                    </label>
                  </div>
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel>排序字段</FieldLabel>
                  <Select value={form.sortBy} onValueChange={value => set('sortBy', value)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="default">默认（priorities）</SelectItem>
                        <SelectItem value="departure">出发时间</SelectItem>
                        <SelectItem value="arrival">到达时间</SelectItem>
                        <SelectItem value="duration">时长</SelectItem>
                        <SelectItem value="price">价格</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <FieldDescription>省略时先按 priorities，再按出发时间；无价报价始终排最后。</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel>倒序</FieldLabel>
                  <div className="flex h-9 items-center">
                    <Switch checked={form.sortReverse} onCheckedChange={value => set('sortReverse', value)} />
                  </div>
                </Field>
              </div>

              <PriorityPicker
                label="航班优先级"
                options={FLIGHT_PROVIDERS}
                value={form.priorityFlights}
                onChange={value => set('priorityFlights', value)}
              />
              <PriorityPicker
                label="火车优先级"
                options={TRAIN_PROVIDERS}
                value={form.priorityTrains}
                onChange={value => set('priorityTrains', value)}
              />
            </FieldGroup>

            <div className="flex items-center gap-3">
              <Button type="submit" disabled={pending}>
                {pending ? <Spinner /> : <PlayIcon data-icon="inline-start" />}
                运行
              </Button>
              <span className="text-xs text-muted-foreground">车票预售期以 12306 为准</span>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          {result ? (
            <ResultHeader result={result} title={`${result.json?.outboundTrains?.length ?? 0} 火车 / ${result.json?.outboundFlights?.length ?? 0} 航班（去程）`} />
          ) : (
            <>
              <CardTitle>结果</CardTitle>
              <CardDescription>运行后在右侧看汇总、供应商状态和逐条报价。</CardDescription>
            </>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ErrorAlert message={error || (result && !result.ok ? result.error : null)} />
          {pending && !result ? <Skeleton className="h-64 w-full" /> : null}

          {result?.json ? (
            <>
              <Warnings warnings={result.json.warnings} />
              <SummaryCards summary={result.json.summary} />
              <ProviderStatuses status={result.json.providerStatus} timings={result.json.timings} />
              <Tabs value={tab} onValueChange={setTab}>
                <TabsList className="w-full">
                  {BUCKETS.map(bucket => (
                    <TabsTrigger key={bucket.key} value={bucket.key}>
                      {bucket.label}
                      <Badge variant="secondary">{result.json[bucket.key]?.length ?? 0}</Badge>
                    </TabsTrigger>
                  ))}
                </TabsList>
                {BUCKETS.map(bucket => (
                  <TabsContent key={bucket.key} value={bucket.key}>
                    <TransportTable offers={result.json[bucket.key]} />
                  </TabsContent>
                ))}
              </Tabs>
            </>
          ) : !pending && !error ? (
            <EmptyResult title="还没有查询结果" description="填好左侧条件后点「运行」。" />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
