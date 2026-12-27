// Synthetic values shaped like travel-ui v3. No live trip or supplier data.
export const fixture = {
  id: 'tr_20270601_100000_sample',
  token: 'synthetic_token_00000001',
  created_at: '2027-06-01T10:00:00+08:00',
  updated_at: '2027-06-02T09:00:00+08:00',
  revision: 3,
  status: 'confirmed',
  title: '山城两日',
  subtitle: '甲城 → 乙城',
  startDate: '2027-06-13',
  days: 2,
  travellers: 2,
  originCity: '甲城',
  destCity: '乙城',
  segments: [{
    id: 'seg_a',
    index: 0,
    label: '去程',
    origin: '甲城',
    destination: '乙城',
    date: '2027-06-13',
    queried_at: '2027-06-01T10:01:00+08:00',
    chosen_id: 'B',
    offers: [
      { id: 'A', title: 'D01', dep_at: '2027-06-13T08:00:00', rank: 1, total_price: 220 },
      {
        id: 'B', title: 'D02', dep_at: '2027-06-13T10:00:00', arr_at: '2027-06-13T12:00:00',
        source_label: '示例车票', total_price: 120.5, price_complete: true, currency: 'CNY',
      },
    ],
  }],
  hotels: [
    {
      id: 'H1', name: '示例客栈', price: 100, address: '乙城北街', selected: true,
      bookingUrl: 'https://example.invalid/b?token=not-a-real-credential',
    },
  ],
  daysDetail: [{
    day: 1,
    date: '2027-06-13',
    title: '老城闲逛',
    stops: [
      { seq: 0, name: '山门', arrive: '13:00', leave: '14:00', lat: 30, lng: 120, ticket_price: 5 },
      {
        seq: 1, name: '河街', arrive: '14:30', travel: { label: '步行', duration_text: '15 分钟' },
        note: '在码头看日落', lat: 30.002, lng: 120.001,
      },
    ],
  }],
  notes: ['轻装出发'],
  budget: { total: 7777, currency: 'CNY' },
  decisions: [
    { action: 'revise', note: '第二天晚点走', at: '2027-06-01T10:08:00+08:00' },
    { action: 'confirm', note: '', at: '2027-06-02T09:00:00+08:00', selected: { seg_a: 'B' } },
  ],
}
