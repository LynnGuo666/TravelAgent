import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeBicycling,
  normalizeGeocode,
  normalizePlaces,
  normalizeReverse,
  normalizeRoute,
  normalizeTransit,
} from '../server/providers/amap.mjs';

test('normalizeGeocode 取坐标与行政区', () => {
  const result = normalizeGeocode({
    geocodes: [{
      formatted_address: '广东省深圳市南山区深南大道10000号',
      province: '广东省', city: '深圳市', district: '南山区', adcode: '440305',
      location: '113.934,22.539', level: '兴趣点',
    }],
  });
  assert.equal(result.provider, '高德');
  assert.equal(result.coordinateSystem, 'GCJ-02');
  assert.equal(result.count, 1);
  assert.deepEqual(result.places[0], {
    formattedAddress: '广东省深圳市南山区深南大道10000号',
    province: '广东省', city: '深圳市', district: '南山区', adcode: '440305',
    level: '兴趣点', lat: 22.539, lng: 113.934,
  });
});

test('normalizePlaces 容忍空 biz_ext / photos', () => {
  const places = normalizePlaces([{
    id: 'B001', name: '世界之窗', type: '风景名胜', typecode: '110000',
    address: '深南大道9037号', location: '113.97,22.53', tel: '0755-26608000',
    distance: '1200', biz_ext: [], photos: [],
  }]);
  assert.equal(places.length, 1);
  assert.equal(places[0].rating, null);
  assert.equal(places[0].cost, null);
  assert.equal(places[0].distanceMeters, 1200);
  assert.equal(places[0].lng, 113.97);
});

test('normalizeReverse 返回结构化地址和周边 POI', () => {
  const result = normalizeReverse({
    regeocode: {
      formatted_address: '广东省深圳市南山区科技园',
      addressComponent: {
        country: '中国', province: '广东省', city: '深圳市', district: '南山区', adcode: '440305',
        township: '粤海街道', streetNumber: { street: '科技南一路', number: '1号', location: '113.95,22.54' },
      },
      pois: [{ id: 'P1', name: '腾讯滨海大厦', location: '113.94,22.52', address: '科技南一路' }],
    },
  });
  assert.equal(result.address, '广东省深圳市南山区科技园');
  assert.equal(result.components.city, '深圳市');
  assert.equal(result.components.street, '科技南一路');
  assert.equal(result.pois[0].name, '腾讯滨海大厦');
});

test('normalizeRoute 把秒转分钟并保留分段', () => {
  const result = normalizeRoute({
    route: {
      paths: [{
        distance: '1234', duration: '600', strategy: '5', toll_distance: '0', tolls: '0', traffic_lights: '3',
        steps: [{ instruction: '向东行驶', road: '深南大道', distance: '500', duration: '120', polyline: '113,22;113.1,22.1' }],
      }],
    },
  }, 'driving');
  assert.equal(result.distanceMeters, 1234);
  assert.equal(result.durationMinutes, 10);
  assert.equal(result.trafficLights, 3);
  assert.equal(result.steps[0].distanceMeters, 500);
});

test('normalizeTransit 展开公交段', () => {
  const result = normalizeTransit({
    route: {
      distance: '8000',
      transits: [{
        duration: '2400', cost: '4', walking_distance: '600',
        segments: [{
          walking: { distance: '300', duration: '240', steps: [] },
          bus: { buslines: [{ name: '地铁1号线', type: '地铁', departure_stop: { name: '深大' }, arrival_stop: { name: '会展中心' }, via_stops: [1, 2, 3], distance: '7000', duration: '1800' }] },
        }],
      }],
    },
  });
  assert.equal(result.mode, 'transit');
  assert.equal(result.durationMinutes, 40);
  assert.equal(result.cost, 4);
  assert.equal(result.segments[0].busLines[0].name, '地铁1号线');
  assert.equal(result.segments[0].busLines[0].viaStops, 3);
});

test('normalizeBicycling 解析 v4 结构', () => {
  const result = normalizeBicycling({
    errcode: 0,
    data: { paths: [{ distance: '1500', duration: '420', steps: [{ instruction: '骑行', distance: '1500' }] }] },
  });
  assert.equal(result.mode, 'bicycling');
  assert.equal(result.distanceMeters, 1500);
  assert.equal(result.durationMinutes, 7);
});

test('高德空分量或越界坐标不会变成 0，保留有效的零度经纬线', () => {
  const malformed = ['', ',', ' , ', '120,', ',30', '120,30,1', '181,1', '120,-91', '0x10,1'];
  const locations = [...malformed, '120,0', '0,-30'];
  const geo = normalizeGeocode({ geocodes: locations.map(location => ({ location })) });
  assert.deepEqual(geo.places.map(({ lat, lng }) => [lat, lng]), [[0, 120], [-30, 0]]);
  const places = normalizePlaces(malformed.map(location => ({ name: '待定位', location })));
  assert.equal(places.length, malformed.length);
  assert.ok(places.every(row => row.lat === null && row.lng === null));
  const reverse = normalizeReverse({ regeocode: { addressComponent: { streetNumber: { location: ',' } } } });
  assert.equal(reverse.components.location, undefined);
});
