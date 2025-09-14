import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Product } from '../models/product.model';
import { FallbackProductGateway } from '../services/fallback-product.gateway';

const STORAGE_KEY = 'comparador-alegre-products-v1';

@Injectable()
export class ProductFacade {
  private gateway = inject(FallbackProductGateway);

  private _products = signal<Product[]>([]);
  private _selectedIds = signal<Set<string>>(new Set());

  products = this._products.asReadonly();
  selectedIds = this._selectedIds.asReadonly();
  selectedProducts = computed(() => this._products().filter(p => this._selectedIds().has(p.id)));

  constructor() {
    // load
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try { this._products.set(JSON.parse(raw)); } catch {}
    }
    // persist
    effect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(this._products())); });
  }

  add(query: string) {
    this.gateway.resolve(query).subscribe({
      next: (p) => {
        this._products.update(list => [p, ...list]);
        this._selectedIds.update(s => new Set([...s, p.id]));
      },
      error: () => {}
    });
  }

  remove(id: string) {
    this._products.update(list => list.filter(p => p.id !== id));
    this._selectedIds.update(s => { const n = new Set(s); n.delete(id); return n; });
  }

  toggleSelect(id: string) {
    this._selectedIds.update(s => {
      const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n;
    });
  }
}
