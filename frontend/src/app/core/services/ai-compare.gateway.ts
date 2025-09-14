import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Product } from '../models/product.model';
import { AiCompareResponse } from '../models/ai-compare.model';

@Injectable({ providedIn: 'root' })
export class AiCompareGateway {
  private http = inject(HttpClient);
  private base = environment.apiBaseUrl;

  compare(products: Product[]): Observable<AiCompareResponse> {
    // envia produtos completos para o backend montar prompt e chamar IA
    return this.http.post<AiCompareResponse>(`${this.base}/compare/ai`, { products });
  }
}

