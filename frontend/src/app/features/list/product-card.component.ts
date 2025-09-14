import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Product } from '../../core/models/product.model';

@Component({
  selector: 'product-card',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="card">
      <div class="row"><div class="title">{{product.name}}</div><span class="badge cat">{{product.category | uppercase}}</span></div>
      <div class="row">
        <span class="badge price">{{ minPrice(product) | currency:'BRL' }}</span>
        <span class="badge time">{{ product.createdAt | date:'short' }}</span>
      </div>
      <div class="row">
        <label class="chk-inline">
          <input type="checkbox" [checked]="selected" (change)="toggle.emit(product.id)" /> Select for comparison
        </label>
        <div class="ops">
          <button class="btn ghost" (click)="remove.emit(product.id)">Remove</button>
        </div>
      </div>
    </div>
  `,
  styles: [`.card{background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.06);border-radius:16px;padding:14px;display:grid;gap:8px}.row{display:flex;align-items:center;justify-content:space-between;gap:10px}.title{font-weight:700}.chk-inline{display:inline-flex;align-items:center;gap:8px}`]
})
export class ProductCardComponent {
  @Input({ required: true }) product!: Product;
  @Input() selected = false;
  @Output() toggle = new EventEmitter<string>();
  @Output() remove = new EventEmitter<string>();
  minPrice(p: Product) { return p.offers?.length ? Math.min(...p.offers.map(o => o.price)) : 0; }
}
