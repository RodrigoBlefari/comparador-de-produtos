import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { Product } from '../models/product.model';

@Injectable({ providedIn: 'root' })
export abstract class ProductGateway {
  abstract resolve(query: string): Observable<Product>;
}

