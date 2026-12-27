import { useState, type FormEvent } from 'react';
import { PlayIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyResult, ErrorAlert, ResultHeader } from '@/components/console/shared';
import { callTool, priceText, type CallResponse } from '@/lib/api';

export function PlacesPanel() {
  const [city, setCity] = useState('深圳');
  const [keyword, setKeyword] = useState('');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CallResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    if (!city.trim()) {
      setError('城市必填');
      return;
    }
    const args: Record<string, unknown> = { city: city.trim() };
    if (keyword.trim()) args.keyword = keyword.trim();

    setPending(true);
    try {
      setResult(await callTool('travel_search_places', args));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }

  const places: any[] = Array.isArray(result?.json?.places) ? result!.json.places : [];

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>查询条件</CardTitle>
          <CardDescription>places：飞猪 POI，带坐标、票务、图片和下单链接。</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="placesCity">城市</FieldLabel>
                <Input id="placesCity" value={city} onChange={event => setCity(event.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="placesKeyword">关键词</FieldLabel>
                <Input id="placesKeyword" placeholder="如 博物馆、夜景" value={keyword} onChange={event => setKeyword(event.target.value)} />
              </Field>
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
            <ResultHeader result={result} title={`${result.json?.count ?? 0} 个地点`} />
          ) : (
            <>
              <CardTitle>结果</CardTitle>
              <CardDescription>运行后查看 POI 坐标、票务和链接。</CardDescription>
            </>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ErrorAlert message={error || (result && !result.ok ? result.error : null)} />
          {pending && !result ? <Skeleton className="h-56 w-full" /> : null}
          {result?.json ? (
            places.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>名称</TableHead>
                    <TableHead>分类</TableHead>
                    <TableHead>坐标</TableHead>
                    <TableHead>参考票价</TableHead>
                    <TableHead>地址</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {places.map((place, index) => (
                    <TableRow key={place?.id || index}>
                      <TableCell className="min-w-40 text-sm font-medium">{place?.name || '—'}</TableCell>
                      <TableCell className="text-xs">{place?.category || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                        {typeof place?.lat === 'number' ? place.lat.toFixed(5) : '—'}, {typeof place?.lng === 'number' ? place.lng.toFixed(5) : '—'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {place?.ticket ? (
                          <>
                            <span className="font-medium">{priceText(place.ticket.price, place.ticket.currency)}</span>
                            {place.ticket.productName ? <Badge variant="secondary" className="ml-1">{place.ticket.productName}</Badge> : null}
                          </>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell className="max-w-64 truncate text-xs text-muted-foreground">{place?.description || '—'}</TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          {place?.bookingUrl ? (
                            <Button variant="outline" size="sm" asChild>
                              <a href={place.bookingUrl} target="_blank" rel="noreferrer">
                                下单
                              </a>
                            </Button>
                          ) : null}
                          {place?.imageUrl ? (
                            <Button variant="ghost" size="sm" asChild>
                              <a href={place.imageUrl} target="_blank" rel="noreferrer">
                                图片
                              </a>
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyResult title="没有地点" description="换关键词再试。" />
            )
          ) : !pending && !error ? (
            <EmptyResult title="还没有查询结果" description="填好左侧条件后点「运行」。" />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
