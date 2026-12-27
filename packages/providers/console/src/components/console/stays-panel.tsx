import { useState, type FormEvent } from 'react';
import { PlayIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyResult, ErrorAlert, ResultHeader } from '@/components/console/shared';
import { callTool, priceText, type CallResponse } from '@/lib/api';

import { isoDate } from '@/lib/api';


function stayTotal(hotel: Record<string, unknown> | null, request: CallResponse['args']) {
  const price = hotel?.totalPrice;
  if (hotel?.priceComplete === true && typeof price === 'number' && Number.isFinite(price) && price >= 0 &&
    typeof hotel.currency === 'string' && /^[A-Z]{3}$/.test(hotel.currency) &&
    typeof hotel.checkInDate === 'string' && hotel.checkInDate === request.checkInDate &&
    Number.isInteger(hotel.stayNights) && hotel.stayNights === request.stayNights) {
    return priceText(price, hotel.currency);
  }
  return '总价待核';
}

export function StaysPanel() {
  const [form, setForm] = useState({
    city: '深圳',
    area: '南山',
    checkInDate: isoDate(7),
    stayNights: '1',
    budget: '',
    size: '12',
  });
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CallResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm(previous => ({ ...previous, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    if (!form.city.trim() || !form.checkInDate || !form.stayNights) {
      setError('城市、入住日期、晚数必填');
      return;
    }
    const args: Record<string, unknown> = {
      city: form.city.trim(),
      checkInDate: form.checkInDate,
      stayNights: Number(form.stayNights),
    };
    if (form.area) args.area = form.area.trim();
    if (form.budget !== '') args.budget = Number(form.budget);
    if (form.size !== '') args.size = Number(form.size);

    setPending(true);
    try {
      setResult(await callTool('travel_search_stays', args));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }

  const hotels: any[] = Array.isArray(result?.json?.hotels) ? result!.json.hotels : [];

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>查询条件</CardTitle>
          <CardDescription>stays：道旅酒店，含价格可用性与原因。</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <FieldGroup>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="stayCity">城市</FieldLabel>
                  <Input id="stayCity" value={form.city} onChange={event => set('city', event.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="stayArea">区域</FieldLabel>
                  <Input id="stayArea" placeholder="可留空" value={form.area} onChange={event => set('area', event.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="checkInDate">入住日期</FieldLabel>
                  <Input id="checkInDate" type="date" value={form.checkInDate} onChange={event => set('checkInDate', event.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="stayNights">晚数</FieldLabel>
                  <Input id="stayNights" type="number" min={1} max={21} value={form.stayNights} onChange={event => set('stayNights', event.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="budget">每晚预算</FieldLabel>
                  <Input id="budget" type="number" min={1} placeholder="不限" value={form.budget} onChange={event => set('budget', event.target.value)} />
                  <FieldDescription>人民币，留空不限</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="size">返回条数</FieldLabel>
                  <Input id="size" type="number" min={1} max={30} value={form.size} onChange={event => set('size', event.target.value)} />
                </Field>
              </div>
            </FieldGroup>
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={pending}>
                {pending ? <Spinner /> : <PlayIcon data-icon="inline-start" />}
                运行
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          {result ? (
            <ResultHeader result={result} title={`${result.json?.count ?? 0} 家酒店 · ${result.json?.pricedCount ?? 0} 家有价`} />
          ) : (
            <>
              <CardTitle>结果</CardTitle>
              <CardDescription>运行后查看真实报价、价格说明和预订链接。</CardDescription>
            </>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ErrorAlert message={error || (result && !result.ok ? result.error : null)} />
          {result?.json ? (
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge variant="outline">{result.json.source}</Badge>
              <Badge variant={result.json.configured ? 'success' : 'outline'}>
                {result.json.configured ? '已配置' : '未配置'}
              </Badge>
              <Badge variant="secondary">预算 {result.json.query?.budget === null ? '不限' : result.json.query?.budget}</Badge>
              <Badge variant="secondary">size {result.json.query?.size}</Badge>
            </div>
          ) : null}
          {pending && !result ? <Skeleton className="h-56 w-full" /> : null}
          {result?.json ? (
            hotels.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>酒店</TableHead>
                    <TableHead>星级</TableHead>
                    <TableHead>每晚参考价</TableHead>
                    <TableHead>{String(result.args.stayNights)} 晚总价</TableHead>
                    <TableHead>说明</TableHead>
                    <TableHead>地址</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {hotels.map((hotel, index) => (
                    <TableRow key={hotel?.id || index}>
                      <TableCell className="min-w-40 text-sm font-medium">{hotel?.name || '—'}</TableCell>
                      <TableCell className="text-xs">{hotel?.starRating ?? '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        <span>{priceText(hotel?.nightlyPrice, hotel?.currency)}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        <span className="font-medium">{stayTotal(hotel, result.args)}</span>
                        {hotel?.hasPrice === false ? (
                          <Badge variant="warning" className="ml-1">
                            无价
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="max-w-56 text-xs text-muted-foreground">{hotel?.priceNote || hotel?.priceBasis || '—'}</TableCell>
                      <TableCell className="max-w-64 truncate text-xs text-muted-foreground">{hotel?.address || '—'}</TableCell>
                      <TableCell>
                        {hotel?.bookingUrl ? (
                          <Button variant="outline" size="sm" asChild>
                            <a href={hotel.bookingUrl} target="_blank" rel="noreferrer">
                              预订
                            </a>
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              result.json.configured ? <EmptyResult title="没有酒店" description="换日期、区域或预算再试。" />
                : <EmptyResult title="酒店数据源尚未配置" description="请在服务端配置道旅凭据后重试。" />
            )
          ) : !pending && !error ? (
            <EmptyResult title="还没有查询结果" description="填好左侧条件后点「运行」。" />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
