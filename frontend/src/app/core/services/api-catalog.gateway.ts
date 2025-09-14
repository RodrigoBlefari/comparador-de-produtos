import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { CatalogGateway, CrudProduct } from './catalog-gateway';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class ApiCatalogGateway extends CatalogGateway {
  private http = inject(HttpClient);
  private base = environment.apiBaseUrl || '/api';

  async list(): Promise<CrudProduct[]> {
    return await firstValueFrom(this.http.get<CrudProduct[]>(`${this.base}/products`));
  }
  async get(id: string): Promise<CrudProduct> {
    return await firstValueFrom(this.http.get<CrudProduct>(`${this.base}/products/${id}`));
  }
  async create(input: CrudProduct): Promise<CrudProduct> {
    return await firstValueFrom(this.http.post<CrudProduct>(`${this.base}/products`, input));
  }
  async update(id: string, input: Partial<CrudProduct>): Promise<CrudProduct> {
    return await firstValueFrom(this.http.put<CrudProduct>(`${this.base}/products/${id}`, input));
  }
  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/products/${id}`));
  }
}
