import { Product } from "../core/models/product.model";

function uid() { return 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

export function generateMockProduct(query: string): Product {
  const now = new Date().toISOString();
  const id = uid();
  const q = query.trim();
  const lower = q.toLowerCase();

  if (/\brtx\s*4090\b|\b4090\b/.test(lower)) {
    return {
      id,
      name: 'NVIDIA GeForce RTX 4090',
      category: 'gpu',
      query: q,
      brand: 'NVIDIA',
      model: 'RTX 4090',
      description: 'GPU topo de linha com 24 GB GDDR6X.',
      attributes: {
        vram_gb: { valueNumber: 24, unit: 'GB' },
        boost_clock_ghz: { valueNumber: 2.52, unit: 'GHz' },
        base_clock_ghz: { valueNumber: 2.23, unit: 'GHz' },
        tdp_w: { valueNumber: 450, unit: 'W' },
        cuda_cores: { valueNumber: 16384 },
        memory_type: { valueText: 'GDDR6X' },
        length_mm: { valueNumber: 304, unit: 'mm' },
        power_connector: { valueText: '16-pin (12VHPWR)' }
      },
      offers: mockOffers(),
      sources: [ { url: 'https://www.nvidia.com/pt-br/geforce/graphics-cards/40-series/rtx-4090/', title: 'RTX 4090', fetchedAt: now } ],
      createdAt: now,
      updatedAt: now,
      ai: { provider: 'mock', model: 'mock-v1', promptVersion: 'v1' }
    };
  }

  if (/(rtx|gtx|radeon|rx|arc)\b/.test(lower)) {
    const brand = /(rtx|gtx)/.test(lower) ? 'NVIDIA' : (/rx|radeon/.test(lower) ? 'AMD' : 'Intel');
    const name = q.toUpperCase();
    const vram = brand === 'AMD' ? 16 : 12;
    const nowIso = new Date().toISOString();
    return {
      id, name, category: 'gpu', query: q, brand, model: name,
      attributes: {
        vram_gb: { valueNumber: vram, unit: 'GB' },
        boost_clock_ghz: { valueNumber: 2.5, unit: 'GHz' },
        base_clock_ghz: { valueNumber: 2.0, unit: 'GHz' },
        tdp_w: { valueNumber: 300, unit: 'W' },
        memory_type: { valueText: 'GDDR6' }
      },
      offers: mockOffers(),
      sources: [{ url: '#', title: name + ' (mock)', fetchedAt: nowIso }],
      createdAt: nowIso, updatedAt: nowIso,
      ai: { provider: 'mock', model: 'mock-v1', promptVersion: 'v1' }
    };
  }

  if (/(ryzen|intel|core|i[3579]-?\d{3,5}|r\d)/.test(lower)) {
    const brand = /(ryzen|amd)/.test(lower) ? 'AMD' : 'Intel';
    const name = q.toUpperCase();
    const cores = brand === 'AMD' ? 8 : 12;
    const threads = brand === 'AMD' ? 16 : 20;
    const nowIso = new Date().toISOString();
    return {
      id, name, category: 'cpu', query: q, brand, model: name,
      attributes: {
        cores: { valueNumber: cores }, threads: { valueNumber: threads },
        base_clock_ghz: { valueNumber: 3.8, unit: 'GHz' },
        boost_clock_ghz: { valueNumber: 5.0, unit: 'GHz' },
        tdp_w: { valueNumber: 105, unit: 'W' },
        cache_l3_mb: { valueNumber: brand === 'AMD' ? 32 : 24, unit: 'MB' },
        socket: { valueText: brand === 'AMD' ? 'AM5' : 'LGA1700' }
      },
      offers: mockOffers(),
      sources: [{ url: '#', title: name + ' (mock)', fetchedAt: nowIso }],
      createdAt: nowIso, updatedAt: nowIso,
      ai: { provider: 'mock', model: 'mock-v1', promptVersion: 'v1' }
    };
  }

  const nowIso = new Date().toISOString();
  return {
    id, name: q, category: 'generic', query: q,
    attributes: {
      rating: { valueNumber: Math.round(3 + Math.random() * 2), unit: '★' },
      weight_kg: { valueNumber: +(1 + Math.random() * 3).toFixed(2), unit: 'kg' }
    },
    offers: mockOffers(),
    sources: [{ url: '#', title: q + ' (mock)', fetchedAt: nowIso }],
    createdAt: nowIso, updatedAt: nowIso,
    ai: { provider: 'mock', model: 'mock-v1', promptVersion: 'v1' }
  };
}

export function mockOffers() {
  const now = new Date().toISOString();
  const base = 500 + Math.random() * 5000;
  const prices = [base * 0.98, base * 1.02, base * 0.95].map(v => +v.toFixed(2));
  return [
    { storeName: 'Loja A', url: '#', price: prices[0], currency: 'BRL', fetchedAt: now },
    { storeName: 'Loja B', url: '#', price: prices[1], currency: 'BRL', fetchedAt: now },
    { storeName: 'Loja C', url: '#', price: prices[2], currency: 'BRL', fetchedAt: now }
  ];
}

