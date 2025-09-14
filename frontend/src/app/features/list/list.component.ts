import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Product } from '../../core/models/product.model';
import { ProductCardComponent } from './product-card.component';

@Component({
  selector: 'list',
  standalone: true,
  imports: [CommonModule, ProductCardComponent],
  template: `
    <div class="panel-head">
      <h2 style="margin:0">Produtos adicionados</h2>
      <button class="btn ghost" (click)="clear()" [disabled]="!products?.length">Limpar tudo</button>
    </div>
    <div class="product-list" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;margin-top:10px">
      <ng-container *ngIf="products?.length; else empty">
        <product-card *ngFor="let p of products" [product]="p" [selected]="selectedIds?.has(p.id)"
          (toggle)="toggle.emit($event)" (remove)="remove.emit($event)"></product-card>
      </ng-container>
      <ng-template #empty><div class="hint">Nenhum produto ainda. Adicione algo acima!</div></ng-template>
    </div>
  `
})
export class ListComponent {
  @Input({ required: true }) products!: Product[];
  @Input({ required: true }) selectedIds!: Set<string>;
  @Output() toggle = new EventEmitter<string>();
  @Output() remove = new EventEmitter<string>();
  @Output() clearAll = new EventEmitter<void>();
  clear(){ this.products?.forEach(p=>this.remove.emit(p.id)); }
}

