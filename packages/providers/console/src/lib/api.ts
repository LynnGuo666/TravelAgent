let token = '';

export function setToken(value: string) {
  token = value;
}

async function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', 'Bearer ' + token);
  return fetch(path, { ...init, headers, redirect: 'error' });
}

export function isoDate(offsetDays: number) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export type CallResponse = {
  ok: boolean;
  tool: string;
  args: Record<string, unknown>;
  tookMs: number;
  status: number;
  requestBytes: number;
  responseBytes: number;
  json: any;
  text: string;
  error?: string;
};

export async function getHealth(): Promise<any> {
  const response = await request('/api/health');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  return data.health ?? data;
}

export async function callTool(tool: string, args: Record<string, unknown>): Promise<CallResponse> {
  const response = await request('/api/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool, args }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
  return data as CallResponse;
}

export function priceText(value: unknown, currency?: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${typeof currency === 'string' && currency ? currency : '币种待核'} ${value}`;
}

export function durationText(minutes: unknown): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) return '—';
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return hours ? `${hours}h ${rest}m` : `${rest}m`;
}

export function legText(departureAt?: unknown, arrivalAt?: unknown): string {
  const dep = typeof departureAt === 'string' ? departureAt : '';
  const arr = typeof arrivalAt === 'string' ? arrivalAt : '';
  if (!dep || !arr) return '—';
  return `${dep.slice(5, 10)} ${dep.slice(11, 16)} → ${arr.slice(5, 10)} ${arr.slice(11, 16)}`;
}

export function dateTimeText(value?: unknown): string {
  return typeof value === 'string' && value ? value.replace('T', ' ').slice(0, 16) : '—';
}

export function bytesText(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value > 1024 ? `${(value / 1024).toFixed(1)} KB` : `${value} B`;
}

export function parseList(value: string): string[] {
  return value.split(',').map(item => item.trim()).filter(Boolean);
}

export function buildCurl(tool: string, args: Record<string, unknown>): string {
  const body = JSON.stringify({ tool, args }).replaceAll("'", "'\\''");
  return `curl -s http://127.0.0.1:4179/api/call \\\n  -H 'Content-Type: application/json' \\\n  -d '${body}'`;
}

export function statusVariant(status: any): 'success' | 'warning' | 'destructive' | 'secondary' | 'outline' {
  if (!status?.configured) return 'outline';
  if (status.error) return 'destructive';
  if (status.partialError) return 'warning';
  if (status.result === 'ok') return 'success';
  return 'secondary';
}

export type UsageCore = {
  calls: number;
  ok: number;
  failed: number;
  offers: number;
  avgMs: number | null;
  lastAt: string | null;
  lastMs: number | null;
  lastError: string | null;
};

export type UsageInfo = UsageCore & { month: UsageCore };

export type LimitInfo = {
  monthly: number | null;
  enforce: boolean;
  source: string | null;
  note: string;
};

export type KeyInfo = {
  provider: string;
  label: string;
  env: string | null;
  available: boolean;
  configured: boolean;
  mode: 'key' | 'trial' | 'missing' | 'keyless';
  masked: string | null;
  limit: LimitInfo;
  quota: { supported: boolean; reason: string };
  usage: UsageInfo | null;
};

export async function getKeys(): Promise<{ providers: KeyInfo[]; note: string }> {
  const response = await request('/api/keys');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
