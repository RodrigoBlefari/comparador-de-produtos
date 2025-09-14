import { Injectable, inject } from '@angular/core';
import { Observable, catchError } from 'rxjs';
import { Product } from '../models/product.model';
import { ProductGateway } from './product-gateway';
import { ApiProductGateway } from './api-product.gateway';
import { MockProductGateway } from './mock-product.gateway';
import { environment } from '../../../environments/environment';
import { ResilienceService } from './resilience.service';

@Injectable({ providedIn: 'root' })
export class FallbackProductGateway extends ProductGateway {
  private api = inject(ApiProductGateway);
  private mock = inject(MockProductGateway);
  private resilience = inject(ResilienceService);

  resolve(query: string): Observable<Product> {
    // Se offline, usa mock direto
    if (!this.resilience.online()) {
      this.resilience.enableMockMode();
      return this.mock.resolve(query);
    }
    // Tenta API; se falhar e permitido, ativa mock mode
    return this.api.resolve(query).pipe(
      catchError((err) => {
        if (environment.useMockOnError) {
          console.warn('[Gateway] API falhou, usando mock. Erro:', err?.message || err);
          this.resilience.enableMockMode();
          return this.mock.resolve(query);
        }
        throw err;
      })
    );
  }
}
