import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorAlert, ResultHeader, Warnings } from '@/components/console/shared';
import { type CallResponse, callTool } from '@/lib/api';

type TripTool = { name: string; inputSchema: unknown };

export function TripPanel() {
  const [discovery, setDiscovery] = useState<CallResponse>();
  const [response, setResponse] = useState<CallResponse>();
  const [selected, setSelected] = useState('');
  const [input, setInput] = useState('{}');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function run(discover: boolean) {
    setError('');
    setResponse(undefined);
    setPending(true);
    if (discover) setDiscovery(undefined);
    try {
      const result = discover
        ? await callTool('travel_trip_discover', {})
        : await callTool('travel_trip_search', { tool: selected, input: JSON.parse(input) });
      if (!result.ok) throw new Error(result.error || '调用失败');
      if (discover) {
        setDiscovery(result);
        setSelected(result.json?.tools?.[0]?.name ?? '');
        setInput('{}');
      } else {
        setResponse(result);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  const tools: TripTool[] = discovery?.json?.tools ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Trip.com</CardTitle>
        <CardDescription>先检查官方服务当前开放的只读查询工具。只提交公开旅行条件，勿输入身份信息或密钥。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Button disabled={pending} className="w-fit" onClick={() => void run(true)}>检查可用工具</Button>
        <ErrorAlert message={error} />
        {discovery && <ResultHeader result={discovery} title={`${tools.length} 个可用工具`} />}
        <Warnings warnings={discovery?.json?.warnings} />
        {tools.length > 0 && (
          <div className="flex flex-col gap-3">
            <select aria-label="查询工具" className="rounded-md border p-2" value={selected} onChange={event => {
              setSelected(event.target.value);
              setInput('{}');
              setResponse(undefined);
            }}>
              {tools.map(tool => <option key={tool.name} value={tool.name}>{tool.name}</option>)}
            </select>
            <details className="text-sm">
              <summary>参数格式</summary>
              <pre className="mt-2 overflow-x-auto text-xs">{JSON.stringify(tools.find(tool => tool.name === selected)?.inputSchema, null, 2)}</pre>
            </details>
            <textarea className="rounded-md border p-3 font-mono text-sm" aria-label="查询参数 JSON"
              rows={6} value={input} onChange={event => setInput(event.target.value)} />
            <Button disabled={pending} className="w-fit" onClick={() => void run(false)}>查询</Button>
          </div>
        )}
        {response && <>
          <ResultHeader result={response} title={response.tool} />
          <Warnings warnings={response.json?.warnings} />
          <pre className="overflow-auto text-xs">{JSON.stringify(response.json?.data, null, 2)}</pre>
        </>}
      </CardContent>
    </Card>
  );
}
