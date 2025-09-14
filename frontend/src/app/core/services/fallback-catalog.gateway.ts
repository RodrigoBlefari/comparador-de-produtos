import { Injectable, inject } from '@angular/core';
import { CatalogGateway, CrudProduct } from './catalog-gateway';
import { ApiCatalogGateway } from './api-catalog.gateway';
import { MockCatalogGateway } from './mock-catalog.gateway';
import { ResilienceService } from './resilience.service';

@Injectable({ providedIn: 'root' })
export class FallbackCatalogGateway extends CatalogGateway {
  private api = inject(ApiCatalogGateway);
  private mock = inject(MockCatalogGateway);
  private resilience = inject(ResilienceService);

  private choose<T>(apiFn: () => Promise<T>, mockFn: () => Promise<T>): Promise<T> {
    if (!this.resilience.online()) {
      this.resilience.enableMockMode();
      return mockFn();
    }
    return apiFn().catch(() => {
      this.resilience.enableMockMode();
      return mockFn();
    });
  }

  list(): Promise<CrudProduct[]> { return this.choose(() => this.api.list(), () => this.mock.list()); }
  get(id: string): Promise<CrudProduct> { return this.choose(() => this.api.get(id), () => this.mock.get(id)); }
  create(input: CrudProduct): Promise<CrudProduct> { return this.choose(() => this.api.create(input), () => this.mock.create(input)); }
  update(id: string, input: Partial<CrudProduct>): Promise<CrudProduct> { return this.choose(() => this.api.update(id, input), () => this.mock.update(id, input)); }
  remove(id: string): Promise<void> { return this.choose(() => this.api.remove(id), () => this.mock.remove(id)); }
}

