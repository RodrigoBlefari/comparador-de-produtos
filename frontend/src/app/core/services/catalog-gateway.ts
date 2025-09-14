import { Injectable } from '@angular/core';

export interface CrudProduct {
  id?: string;
  name: string;
  category: string;
  description?: string;
  attributes?: Record<string, any>;
  offers?: Array<any>;
  sources?: Array<any>;
  createdAt?: string;
  updatedAt?: string;
}

@Injectable({ providedIn: 'root' })
export abstract class CatalogGateway {
  abstract list(): Promise<CrudProduct[]>;
  abstract get(id: string): Promise<CrudProduct>;
  abstract create(input: CrudProduct): Promise<CrudProduct>;
  abstract update(id: string, input: Partial<CrudProduct>): Promise<CrudProduct>;
  abstract remove(id: string): Promise<void>;
}

