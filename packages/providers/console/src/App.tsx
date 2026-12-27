import { useCallback, useEffect, useState } from 'react';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AttractionsPanel } from '@/components/console/attractions-panel';
import { HealthHeader } from '@/components/console/health-header';
import { KeysPanel } from '@/components/console/keys-panel';
import { MapPanel } from '@/components/console/map-panel';
import { PlacesPanel } from '@/components/console/places-panel';
import { StaysPanel } from '@/components/console/stays-panel';
import { TransportPanel } from '@/components/console/transport-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TripPanel } from '@/components/console/trip-panel';
import { getHealth, setToken } from '@/lib/api';

export default function App() {
  const [health, setHealth] = useState<any>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem('travel-console-theme') === 'dark');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('travel-console-theme', dark ? 'dark' : 'light');
  }, [dark]);

  const refresh = useCallback(async () => {
    setLoadingHealth(true);
    setHealthError(null);
    try {
      setHealth(await getHealth());
    } catch (cause) {
      setHealthError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 p-4 sm:p-6">
      <HealthHeader
        health={health}
        error={healthError}
        loading={loadingHealth}
        onRefresh={() => void refresh()}
        dark={dark}
        onToggleDark={() => setDark(value => !value)}
      />

      {healthError === 'HTTP 401' ? (
        <form className="flex max-w-lg gap-3" onSubmit={event => {
          event.preventDefault();
          setToken(String(new FormData(event.currentTarget).get('token') || '').trim());
          event.currentTarget.reset();
          void refresh();
        }}>
          <Input type="password" name="token" aria-label="网关访问令牌" placeholder="网关访问令牌" required />
          <Button type="submit">连接</Button>
        </form>
      ) : (
      <Tabs defaultValue="transport">
        <TabsList className="h-auto w-fit max-w-full flex-wrap">
          <TabsTrigger value="transport">交通</TabsTrigger>
          <TabsTrigger value="stays">酒店</TabsTrigger>
          <TabsTrigger value="attractions">门票</TabsTrigger>
          <TabsTrigger value="places">地点</TabsTrigger>
          <TabsTrigger value="map">地图</TabsTrigger>
          <TabsTrigger value="trip">Trip.com</TabsTrigger>
          <TabsTrigger value="keys">来源与配额</TabsTrigger>
        </TabsList>
        <TabsContent value="transport">
          <TransportPanel />
        </TabsContent>
        <TabsContent value="stays">
          <StaysPanel />
        </TabsContent>
        <TabsContent value="attractions">
          <AttractionsPanel />
        </TabsContent>
        <TabsContent value="places">
          <PlacesPanel />
        </TabsContent>
        <TabsContent value="map">
          <MapPanel />
        </TabsContent>
        <TabsContent value="trip"><TripPanel /></TabsContent>
        <TabsContent value="keys">
          <KeysPanel />
        </TabsContent>
      </Tabs>
      )}

      <footer className="text-xs text-muted-foreground">
        调试台与 MCP 使用同一套查询工具。供应商密钥只保存在服务端。
      </footer>
    </div>
  );
}
