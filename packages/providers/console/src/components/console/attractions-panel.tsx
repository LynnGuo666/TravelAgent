import { useState, type FormEvent } from 'react';
import { PlayIcon, PlusIcon, Trash2Icon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyResult, ErrorAlert, ResultHeader } from '@/components/console/shared';
import { PriorityPicker } from '@/components/console/priority-picker';
import { callTool, isoDate, priceText, type CallResponse } from '@/lib/api';

const ATTRACTION_PROVIDERS = [
  { value: 'flyai', label: '飞猪' },
  { value: 'tuniu', label: '途牛' },
];

export function AttractionsPanel() {
  const [city, setCity] = useState('深圳');
  const [places, setPlaces] = useState([{ name: '世界之窗', visitDate: isoDate(8) }]);
  const [priorities, setPriorities] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CallResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  function updatePlace(index: number, key: 'name' | 'visitDate', value: string) {
    setPlaces(previous => previous.map((place, itemIndex) => (itemIndex === index ? { ...place, [key]: value } : place)));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    if (!city.trim()) {
      setError('城市必填');
      return;
    }
    if (!places.length || places.some(place => !place.name.trim() || !place.visitDate)) {
      setError('每个景点都要填名称和日期');
      return;
    }
    const args: Record<string, unknown> = {
      city: city.trim(),
      places: places.map(place => ({ id: place.name.trim(), name: place.name.trim(), visitDate: place.visitDate })),
    };
    const order = priorities;
    if (order.length) args.priorities = { attractions: order };

    setPending(true);
    try {
      setResult(await callTool('travel_search_attractions', args));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }

  const offers: any[] = Array.isArray(result?.json?.offers) ? result!.json.offers : [];

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>查询条件</CardTitle>
          <CardDescription>attractions：飞猪 + 途牛门票，最多 7 个景点。</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="attractionCity">城市</FieldLabel>
                <Input id="attractionCity" value={city} onChange={event => setCity(event.target.value)} />
              </Field>

              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <FieldLabel>景点</FieldLabel>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={places.length >= 7}
                    onClick={() => setPlaces(previous => [...previous, { name: '', visitDate: isoDate(8) }])}
                  >
                    <PlusIcon data-icon="inline-start" />
                    添加
                  </Button>
                </div>
                {places.map((place, index) => (
                  <div key={index} className="flex items-end gap-2">
                    <Field className="flex-1">
                      <Input
                        placeholder="景点名称"
                        value={place.name}
                        onChange={event => updatePlace(index, 'name', event.target.value)}
                      />
                    </Field>
                    <Field className="w-40">
                      <Input type="date" value={place.visitDate} onChange={event => updatePlace(index, 'visitDate', event.target.value)} />
                    </Field>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="删除景点"
                      disabled={places.length === 1}
                      onClick={() => setPlaces(previous => previous.filter((_, itemIndex) => itemIndex !== index))}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                ))}
              </div>

              <PriorityPicker
                label="门票优先级"
                options={ATTRACTION_PROVIDERS}
                value={priorities}
                onChange={setPriorities}
                description="点击顺序即优先级，再点一次取消；留空使用默认顺序。"
              />
            </FieldGroup>

            <Button type="submit" disabled={pending}>
              {pending ? <Spinner /> : <PlayIcon data-icon="inline-start" />}
              运行
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          {result ? (
            <ResultHeader result={result} title={`${result.json?.count ?? 0} 个报价 · ${result.json?.pricedCount ?? 0} 个有价`} />
          ) : (
            <>
              <CardTitle>结果</CardTitle>
              <CardDescription>运行后比较两家 OTA 的票种与价格。</CardDescription>
            </>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ErrorAlert message={error || (result && !result.ok ? result.error : null)} />
          {pending && !result ? <Skeleton className="h-56 w-full" /> : null}
          {result?.json ? (
            offers.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>景点</TableHead>
                    <TableHead>票种</TableHead>
                    <TableHead>价格</TableHead>
                    <TableHead>来源</TableHead>
                    <TableHead>游玩日期</TableHead>
                    <TableHead>报价对应日期</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {offers.map((offer, index) => (
                    <TableRow key={offer?.id || index}>
                      <TableCell className="text-sm font-medium">{offer?.name || '—'}</TableCell>
                      <TableCell className="text-xs">{offer?.productName || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        <span className="font-medium">{priceText(offer?.price, offer?.currency)}</span>
                        {offer?.startingPrice ? (
                          <Badge variant="secondary" className="ml-1">
                            起价
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs">{offer?.provider || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{offer?.requestedDate || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs"><span>{offer?.priceDate || '待核实'}</span>
                        {offer?.priceComplete === false && <div className="text-muted-foreground">需核实当日价格</div>}
                      </TableCell>
                      <TableCell>
                        {offer?.bookingUrl ? (
                          <Button variant="outline" size="sm" asChild>
                            <a href={offer.bookingUrl} target="_blank" rel="noreferrer">
                              打开
                            </a>
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyResult title="没有门票报价" description="换个景点名或日期再试。" />
            )
          ) : !pending && !error ? (
            <EmptyResult title="还没有查询结果" description="填好左侧条件后点「运行」。" />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
