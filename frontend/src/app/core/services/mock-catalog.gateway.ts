import { Injectable } from '@angular/core';
import { CatalogGateway, CrudProduct } from './catalog-gateway';

@Injectable({ providedIn: 'root' })
export class MockCatalogGateway extends CatalogGateway {
  private data: CrudProduct[] = [];
  async list(): Promise<CrudProduct[]> { return this.data.slice(); }
  async get(id: string): Promise<CrudProduct> {
    const it = this.data.find(d => d.id === id);
    if (!it) throw new Error('not found');
    return it;
  }
  async create(input: CrudProduct): Promise<CrudProduct> {
    const now = new Date().toISOString();
    const it: CrudProduct = { ...input, id: Math.random().toString(36).slice(2), createdAt: now, updatedAt: now };
    this.data.unshift(it);
    return it;
  }
  async update(id: string, input: Partial<CrudProduct>): Promise<CrudProduct> {
    const idx = this.data.findIndex(d => d.id === id);
    if (idx === -1) throw new Error('not found');
    const now = new Date().toISOString();
    const updated = { ...this.data[idx], ...input, updatedAt: now } as CrudProduct;
    this.data[idx] = updated;
    return updated;
  }
  async remove(id: string): Promise<void> {
    this.data = this.data.filter(d => d.id !== id);
  }
}

