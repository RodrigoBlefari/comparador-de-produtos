import { Injectable } from '@angular/core';
import { AttributeDef, BetterDirection, Product } from '../models/product.model';

export interface CompareCell { text: string; norm?: number; isBest?: boolean; unit?: string; }
export interface CompareRow { key: string; label: string; better: BetterDirection; cells: CompareCell[]; }
export interface CompareResult { products: Product[]; rows: CompareRow[]; scores: number[]; topScore: number; }

@Injectable({ providedIn: 'root' })
export class ComparisonService {
  compare(products: Product[], onlyCommon: boolean): CompareResult {
    const defs: Record<string, AttributeDef> | any = {};
    products.forEach(p => {
      const d = p.attributeDefs || {};
      Object.values(d).forEach(def => { if (!defs[def.key]) defs[def.key] = def; });
    });

    const attrKeys = new Set<string>();
    products.forEach(p => Object.keys(p.attributes || {}).forEach(k => attrKeys.add(k)));
    let keys = Array.from(attrKeys);
    if (onlyCommon) keys = keys.filter(k => products.every(p => p.attributes[k] !== undefined));

    const rank = (k: string) => (defs[k]?.weight ?? defs[k]?.['order'] ?? 1000);
    const numeric = keys.filter(k => (defs[k]?.type || 'number') === 'number').sort((a,b) => rank(a)-rank(b));
    const rest = keys.filter(k => !numeric.includes(k)).sort((a,b) => rank(a)-rank(b));

    const norms: Record<string, { id: string; norm: number; raw: number }[]> = {};
    numeric.forEach(k => {
      const vals = products.map(p => ({ id: p.id, v: p.attributes[k]?.valueNumber }));
      const present = vals.filter(x => typeof x.v === 'number') as { id: string; v: number }[];
      if (!present.length) return;
      const min = Math.min(...present.map(x => x.v));
      const max = Math.max(...present.map(x => x.v));
      const range = Math.max(1e-9, max - min);
      const better = defs[k]?.better || 'higher';
      const target = defs[k]?.targetValue;
      norms[k] = present.map(({ id, v }) => {
        let n = (v - min) / range;
        if (better === 'lower') n = 1 - n;
        if (better === 'target' && typeof target === 'number') {
          n = 1 - Math.min(1, Math.abs(v - target) / range);
        }
        n = Math.max(0, Math.min(1, n));
        return { id, norm: n, raw: v };
      });
    });

    const scores = products.map(p => {
      let sum = 0, wsum = 0;
      numeric.forEach(k => {
        const def = defs[k];
        const w = def?.weight ?? 1;
        const arr = norms[k] || [];
        const it = arr.find(r => r.id === p.id);
        if (!it) return;
        sum += it.norm * w; wsum += w;
      });
      return wsum > 0 ? sum / wsum : 0;
    });

    const topScore = scores.length ? Math.max(...scores) : 0;

    const makeRow = (k: string): CompareRow => {
      const def: AttributeDef = defs[k] || { key: k, label: k, type: 'string', better: 'higher' } as AttributeDef;
      let best = -1;
      if (numeric.includes(k)) {
        const arr = norms[k] || [];
        best = arr.length ? Math.max(...arr.map(x => x.norm)) : -1;
      }
      const cells: CompareCell[] = products.map(p => {
        const a = p.attributes[k];
        if (!a) return { text: '—' };
        if (typeof a.valueNumber === 'number') {
          const arr = norms[k] || [];
          const it = arr.find(x => x.id === p.id);
          const unit = a.unit;
          return { text: `${a.valueNumber}${unit ? ' ' + unit : ''}`, norm: it?.norm, isBest: it ? Math.abs(it.norm - best) < 1e-9 : false, unit };
        }
        if (a.valueText) return { text: a.valueText };
        return { text: '—' };
      });
      return { key: k, label: def.label || k, better: def.better, cells };
    };

    const rows: CompareRow[] = [...numeric.map(makeRow), ...rest.map(makeRow)];
    return { products, rows, scores, topScore };
  }
}
