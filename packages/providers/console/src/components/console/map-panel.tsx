import { useState, type FormEvent } from 'react';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyResult, ErrorAlert, ResultHeader } from '@/components/console/shared';
import { callTool, priceText, type CallResponse } from '@/lib/api';

type Action = 'search' | 'geocode' | 'reverse' | 'directions';

const TOOL: Record<Action, string> = {
  search: 'travel_map_search_places',
  geocode: 'travel_map_geocode',
  reverse: 'travel_map_reverse_geocode',
  directions: 'travel_map_directions',
};

function distanceText(meters: unknown) {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return '—';
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}

function PlacesTable({ places }: { places: any[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>名称</TableHead>
          <TableHead>地址</TableHead>
          <TableHead>坐标</TableHead>
          <TableHead>电话</TableHead>
          <TableHead>评分/人均</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {places.map((place, index) => (
          <TableRow key={place?.id || index}>
            <TableCell className="min-w-36 text-sm font-medium">{place?.name || place?.formattedAddress || '—'}</TableCell>
            <TableCell className="max-w-72 text-xs text-muted-foreground">{place?.address || place?.formattedAddress || '—'}</TableCell>
            <TableCell className="whitespace-nowrap font-mono text-xs">
              {typeof place?.lat === 'number' ? place.lat.toFixed(5) : '—'}, {typeof place?.lng === 'number' ? place.lng.toFixed(5) : '—'}
            </TableCell>
            <TableCell className="whitespace-nowrap text-xs">{place?.tel || '—'}</TableCell>
            <TableCell className="whitespace-nowrap text-xs">
              {place?.rating ? `★ ${place.rating}` : '—'}
              {place?.cost ? ` · ${priceText(place.cost, 'CNY')}` : ''}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function RouteResult({ data }: { data: any }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{data.provider}</Badge>
        <Badge variant="secondary">{data.mode}</Badge>
        <Badge variant="secondary">{distanceText(data.distanceMeters)}</Badge>
        <Badge variant="secondary">{data.durationMinutes ?? '—'} 分钟</Badge>
        {data.cost ? <Badge variant="secondary">¥{data.cost}</Badge> : null}
        {data.fallbackFrom ? <Badge variant="warning">已从 {data.fallbackFrom} 回退</Badge> : null}
      </div>
      {data.mapkitError ? (
        <p className="text-xs text-muted-foreground">MapKit 失败原因：{data.mapkitError}</p>
      ) : null}
      {data.fallbackError ? (
        <p className="text-xs text-muted-foreground">回退原因：{data.fallbackError}</p>
      ) : null}
      {data.coordinateNote ? <p className="text-xs text-muted-foreground">{data.coordinateNote}</p> : null}

      {Array.isArray(data.segments) && data.segments.length ? (
        <div className="flex flex-col gap-2">
          {data.segments.map((segment: any, index: number) => (
            <div key={index} className="rounded-md border p-3 text-xs">
              <div className="mb-1 font-medium">第 {index + 1} 段</div>
              {segment.walking ? <div>步行 {distanceText(segment.walking.distanceMeters)} · {Math.round((segment.walking.durationSeconds || 0) / 60)} 分钟</div> : null}
              {segment.busLines?.map((line: any, lineIndex: number) => (
                <div key={lineIndex}>
                  {line.name}：{line.departureStop} → {line.arrivalStop}（{line.viaStops} 站）
                </div>
              ))}
              {segment.railway ? <div>铁路：{segment.railway.name} {segment.railway.trip || ''}</div> : null}
              {segment.taxi ? <div>打车 {distanceText(segment.taxi.distanceMeters)}</div> : null}
            </div>
          ))}
        </div>
      ) : null}

      {Array.isArray(data.steps) && data.steps.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>指令</TableHead>
              <TableHead>距离</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.steps.map((step: any, index: number) => (
              <TableRow key={index}>
                <TableCell className="text-xs text-muted-foreground">{index + 1}</TableCell>
                <TableCell className="text-xs">{step.instruction || '—'}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">{distanceText(step.distanceMeters)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
    </div>
  );
}

export function MapPanel() {
  const [action, setAction] = useState<Action>('search');
  const [form, setForm] = useState({
    query: '世界之窗',
    city: '深圳',
    limit: '10',
    address: '深圳市南山区深南大道10000号',
    lat: '22.539',
    lng: '113.934',
    mode: 'driving',
    provider: 'auto',
    originLat: '22.5431',
    originLng: '114.0579',
    destLat: '22.535',
    destLng: '113.974',
    includeGeometry: false,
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
    const args: Record<string, unknown> = {};
    try {
      if (action === 'search') {
        if (!form.query.trim()) throw new Error('关键词必填');
        args.query = form.query.trim();
        if (form.city) args.city = form.city.trim();
        if (form.limit) args.limit = Number(form.limit);
      } else if (action === 'geocode') {
        if (!form.address.trim()) throw new Error('地址必填');
        args.address = form.address.trim();
        if (form.city) args.city = form.city.trim();
      } else if (action === 'reverse') {
        args.lat = Number(form.lat);
        args.lng = Number(form.lng);
      } else {
        args.mode = form.mode;
        args.origin = { lat: Number(form.originLat), lng: Number(form.originLng) };
        args.destination = { lat: Number(form.destLat), lng: Number(form.destLng) };
        if (form.mode === 'transit') args.city = form.city.trim();
        if (form.includeGeometry) args.includeGeometry = true;
      }
      // 四个工具都支持 provider；auto 是默认值，显式传出去让服务端行为可见。
      args.provider = form.provider;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }

    setPending(true);
    try {
      setResult(await callTool(TOOL[action], args));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }

  const json = result?.json;

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>查询条件</CardTitle>
          <CardDescription>高德负责国内 POI/公交；驾车步行 auto 优先 MapKit。</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel>操作</FieldLabel>
                <Select value={action} onValueChange={value => setAction(value as Action)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="search">POI 搜索</SelectItem>
                      <SelectItem value="geocode">地理编码</SelectItem>
                      <SelectItem value="reverse">逆地理编码</SelectItem>
                      <SelectItem value="directions">路线</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel>供应商</FieldLabel>
                <Select value={form.provider} onValueChange={value => set('provider', value)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="auto">自动选择</SelectItem>
                      <SelectItem value="amap">高德</SelectItem>
                      <SelectItem value="mapkit">MapKit</SelectItem>
                      <SelectItem value="osm">OpenStreetMap</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>自动模式下会尝试可用的备用来源。</FieldDescription>
              </Field>

              {action === 'search' ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="mapQuery">关键词</FieldLabel>
                    <Input id="mapQuery" value={form.query} onChange={event => set('query', event.target.value)} />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="mapCity">城市</FieldLabel>
                      <Input id="mapCity" value={form.city} onChange={event => set('city', event.target.value)} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="mapLimit">条数</FieldLabel>
                      <Input id="mapLimit" type="number" min={1} max={25} value={form.limit} onChange={event => set('limit', event.target.value)} />
                    </Field>
                  </div>
                </>
              ) : null}

              {action === 'geocode' ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="mapAddress">地址</FieldLabel>
                    <Input id="mapAddress" value={form.address} onChange={event => set('address', event.target.value)} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="mapGeoCity">城市</FieldLabel>
                    <Input id="mapGeoCity" value={form.city} onChange={event => set('city', event.target.value)} />
                  </Field>
                </>
              ) : null}

              {action === 'reverse' ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="mapLat">纬度</FieldLabel>
                    <Input id="mapLat" value={form.lat} onChange={event => set('lat', event.target.value)} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="mapLng">经度</FieldLabel>
                    <Input id="mapLng" value={form.lng} onChange={event => set('lng', event.target.value)} />
                  </Field>
                </div>
              ) : null}

              {action === 'directions' ? (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel>方式</FieldLabel>
                      <Select value={form.mode} onValueChange={value => set('mode', value)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="driving">驾车</SelectItem>
                            <SelectItem value="walking">步行</SelectItem>
                            <SelectItem value="transit">公交</SelectItem>
                            <SelectItem value="bicycling">骑行</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                  <Field>
                    <FieldLabel htmlFor="mapTransitCity">公交城市</FieldLabel>
                    <Input id="mapTransitCity" value={form.city} onChange={event => set('city', event.target.value)} />
                    <FieldDescription>公交路线必填；跨城可再加 cityd（接口支持，这里先不展开）。</FieldDescription>
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="originLat">起点纬度</FieldLabel>
                      <Input id="originLat" value={form.originLat} onChange={event => set('originLat', event.target.value)} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="originLng">起点经度</FieldLabel>
                      <Input id="originLng" value={form.originLng} onChange={event => set('originLng', event.target.value)} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="destLat">终点纬度</FieldLabel>
                      <Input id="destLat" value={form.destLat} onChange={event => set('destLat', event.target.value)} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="destLng">终点经度</FieldLabel>
                      <Input id="destLng" value={form.destLng} onChange={event => set('destLng', event.target.value)} />
                    </Field>
                  </div>
                  <Field>
                    <FieldLabel>返回折线</FieldLabel>
                    <div className="flex h-9 items-center">
                      <Switch checked={form.includeGeometry} onCheckedChange={value => set('includeGeometry', value)} />
                    </div>
                  </Field>
                </>
              ) : null}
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
            <ResultHeader result={result} title={`${TOOL[action]} · ${result.tookMs} ms`} />
          ) : (
            <>
              <CardTitle>结果</CardTitle>
              <CardDescription>请检查实际来源和坐标系，避免 GCJ-02 与 WGS-84 混用。</CardDescription>
            </>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ErrorAlert message={error || (result && !result.ok ? result.error : null)} />
          {pending && !result ? <Skeleton className="h-56 w-full" /> : null}

          {json?.coordinateSystem && <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="outline">{json.provider}</Badge><Badge variant="secondary">{json.coordinateSystem}</Badge>
            {json.estimated && <Badge variant="warning">估算</Badge>}
          </div>}
          {json?.estimateNote && <div className="text-xs">{json.estimateNote}</div>}
          {json?.places?.length ? <PlacesTable places={json.places} /> : null}

          {json?.address ? (
            <div className="flex flex-col gap-2">
              <div className="text-sm font-medium">{json.address}</div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {[json.components?.province, json.components?.city, json.components?.district, json.components?.township, json.components?.street, json.components?.number]
                  .filter(Boolean)
                  .map((part: string) => <Badge key={part} variant="secondary">{part}</Badge>)}
              </div>
              {json.pois?.length ? <PlacesTable places={json.pois} /> : null}
            </div>
          ) : null}

          {json?.mode && json?.distanceMeters !== undefined ? <RouteResult data={json} /> : null}

          {!pending && !error && !json ? <EmptyResult title="还没有查询结果" description="选一个操作，填好条件后点「运行」。" /> : null}
        </CardContent>
      </Card>
    </div>
  );
}
