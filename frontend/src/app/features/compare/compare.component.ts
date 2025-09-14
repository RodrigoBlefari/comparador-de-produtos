
 // AI compare support state hooks added

import { Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Product } from '../../core/models/product.model';
import { ComparisonService } from '../../core/services/comparison.service';

@Component({
  selector: 'compare',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="panel-head commercial">
      <div class="brand">
        <h2>Product Comparison</h2>
        <p class="tag">Select 2–4 items, then compare with AI</p>
      </div>
      <div class="actions">
        <label class="chk">
          <input type="checkbox" [checked]="onlyCommon" (change)="onlyCommonChange.emit($any($event.target).checked)">
          <span>Show common attributes only</span>
        </label>
        <button class="btn primary" (click)="onAiCompare()" [disabled]="!canAi() || loading()">{{ loading() ? 'Comparing…' : 'Compare with AI' }}</button>
      </div>
    </div>

    <ng-container *ngIf="products?.length >= 2; else needTwo">
      <div *ngIf="!ai" class="cta">Ready to compare? Click “Compare with AI”.</div>
      <div *ngIf="ai" class="panel summary">
        <h3>AI Summary</h3>
        <pre class="summary-text">{{ ai?.report?.summary?.commentary }}</pre>
      </div>
      <div *ngIf="ai" class="table-wrap">
        <table class="compare-table">
          <thead>
            <tr>
              <th>Attribute</th>
              <th *ngFor="let p of vm().products">
                <div class="prod"><div class="name">{{ p.name }}</div><div class="meta">Score: {{ (vm().scores[vm().products.indexOf(p)]*100) | number:'1.0-0' }}%</div></div>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let r of vm().rows">
              <td><strong>{{ r.label }}</strong> <div class="meta small">{{ dirText(r.better) }}</div></td>
              <td *ngFor="let c of r.cells" [class.best]="c.isBest" [style.background]="c.norm!=null ? colorFromNorm(c.norm) : ''" class="attr-cell">
                <span class="val">{{ c.text }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </ng-container>
    <ng-template #needTwo>
      <div class="hint">Select at least 2 products to compare.</div>
    </ng-template>
  `,
  styles: [
    `:host{display:block}
    .commercial{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 0}
    .brand .tag{color:#8a8fa3;margin:0}
    .actions{display:flex;align-items:center;gap:12px}
    .chk{display:inline-flex;align-items:center;gap:8px;color:#8a8fa3}
    .btn{padding:10px 14px;border-radius:8px;border:1px solid #e2e8f0;background:#fff;color:#111;font-weight:600;cursor:pointer}
    .btn.primary{background:linear-gradient(90deg,#2563eb,#7c3aed);color:#fff;border:none}
    .cta{border:1px dashed #e2e8f0;border-radius:10px;padding:14px;color:#64748b;margin:10px 0;background:#fafafa}
    .panel.summary{border:1px solid #e2e8f0;border-radius:10px;padding:14px;background:#fff}
    .summary-text{white-space:pre-wrap;margin:0;color:#1f2937}
    .table-wrap{overflow:auto;border-radius:10px;border:1px solid #e2e8f0;margin-top:10px;background:#fff}
    .compare-table{width:100%;border-collapse:separate;border-spacing:0}
    .compare-table thead th{background:#f8fafc;color:#0f172a;text-align:left;padding:12px;border-bottom:1px solid #e2e8f0}
    .compare-table tbody td{padding:12px;border-bottom:1px solid #f1f5f9;color:#0f172a}
    .compare-table tbody tr:nth-child(even){background:#fcfdff}
    .attr-cell{position:relative}
    .attr-cell.best::after{content:'Best';position:absolute;top:8px;right:8px;background:#16a34a;color:#fff;font-size:11px;padding:2px 6px;border-radius:6px}
    .prod .name{font-weight:600}
    .meta{color:#64748b}
    .meta.small{font-size:12px}
    .hint{padding:14px;border-radius:10px;background:#fff;border:1px solid #e2e8f0;color:#64748b}
    `
  ]
})
export class CompareComponent {
  private svc = inject(ComparisonService);
  @Input({ required: true }) products!: Product[];
  @Input() onlyCommon = false;
  @Output() onlyCommonChange = new EventEmitter<boolean>();
  vm = computed(() => this.svc.compare(this.products || [], this.onlyCommon));
  colorFromNorm(n: number) { const hue = 120 * n; return `hsl(${hue} 80% 50%)`; }
  dirText(b: any) { return b==='higher' ? 'higher is better' : b==='lower' ? 'lower is better' : 'target is best'; }
  loading = signal(false);
  ai: any = null;
  canAi() { return Array.isArray(this.products) && this.products.length >= 2 && this.products.length <= 4; }
  onAiCompare() {
    if (!this.canAi()) return;
    this.loading.set(true);
    fetch('/api/compare/ai', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ products: this.products }) })
      .then(r=>r.json()).then(r=>{ this.ai = r; this.loading.set(false); })
      .catch(()=> this.loading.set(false));
  }
}
