import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Product } from '../models/product.model';
import { environment } from '../../../environments/environment';
import { ProductGateway } from './product-gateway';

@Injectable({ providedIn: 'root' })
export class ApiProductGateway extends ProductGateway {
  private http = inject(HttpClient);
  private base = environment.apiBaseUrl;
  resolve(query: string): Observable<Product> {
    return this.http.post<Product>(`${this.base}/resolve`, { query });
  }
}

