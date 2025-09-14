import { Injectable, computed, inject, signal } from '@angular/core';
import { FallbackCatalogGateway } from '../services/fallback-catalog.gateway';
import { CrudProduct } from '../services/catalog-gateway';

@Injectable({ providedIn: 'root' })
export class CatalogFacade {
  private gateway = inject(FallbackCatalogGateway);
  private _items = signal<CrudProduct[]>([]);
  readonly items = this._items.asReadonly();
  readonly count = computed(() => this._items().length);

  async refresh() {
    const list = await this.gateway.list();
    this._items.set(list);
  }
  async get(id: string) {
    return await this.gateway.get(id);
  }
  async create(input: CrudProduct) {
    const it = await this.gateway.create(input);
    this._items.update(arr => [it, ...arr]);
    return it;
  }
  async update(id: string, input: Partial<CrudProduct>) {
    const it = await this.gateway.update(id, input);
    this._items.update(arr => arr.map(x => x.id === id ? it : x));
    return it;
  }
  async remove(id: string) {
    await this.gateway.remove(id);
    this._items.update(arr => arr.filter(x => x.id !== id));
  }
}

