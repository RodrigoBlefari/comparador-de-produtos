import { Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';
import { Product } from '../models/product.model';
import { ProductGateway } from './product-gateway';
import { generateMockProduct } from '../../mocks/mock-data';

@Injectable({ providedIn: 'root' })
export class MockProductGateway extends ProductGateway {
  resolve(query: string): Observable<Product> {
    return of(generateMockProduct(query));
  }
}
