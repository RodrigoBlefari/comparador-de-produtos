import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { CatalogFacade } from '../../core/state/catalog.facade';

@Component({
  selector: 'app-products-list',
  standalone: true,
  imports: [CommonModule, RouterLink],
  template: `
    <div class="crud">
      <div class="crud__header">
        <h2 class="crud__title">Produtos ({{ facade.count() }})</h2>
        <a class="btn btn--primary" [routerLink]="['/admin/products/new']">Novo</a>
      </div>
      <div class="crud__table" *ngIf="facade.items().length; else empty">
        <div class="crud__row crud__row--head">
          <div class="crud__cell crud__cell--name">Nome</div>
          <div class="crud__cell crud__cell--category">Categoria</div>
          <div class="crud__cell crud__cell--dates">Atualizado</div>
          <div class="crud__cell crud__cell--actions">Ações</div>
        </div>
        <div class="crud__row" *ngFor="let p of facade.items()">
          <div class="crud__cell crud__cell--name">{{ p.name }}</div>
          <div class="crud__cell crud__cell--category">{{ p.category }}</div>
          <div class="crud__cell crud__cell--dates">{{ p.updatedAt | date:'short' }}</div>
          <div class="crud__cell crud__cell--actions">
            <a class="btn btn--ghost" [routerLink]="['/admin/products', p.id]">Editar</a>
            <button class="btn btn--danger" (click)="onRemove(p.id!)">Excluir</button>
          </div>
        </div>
      </div>
      <ng-template #empty>
        <div class="crud__empty">Nenhum produto cadastrado.</div>
      </ng-template>
    </div>
  `,
  styleUrls: ['./products-list.component.scss']
})
export class ProductsListComponent implements OnInit {
  facade = inject(CatalogFacade);
  private router = inject(Router);
  async ngOnInit() { await this.facade.refresh(); }
  async onRemove(id: string) {
    if (confirm('Excluir este item?')) await this.facade.remove(id);
  }
}
