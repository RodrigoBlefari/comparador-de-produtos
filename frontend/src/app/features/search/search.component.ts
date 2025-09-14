import { Component, EventEmitter, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'search',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <h2>Add Product</h2>
    <div style="display:flex;gap:10px;">
      <input [(ngModel)]="query" name="q" placeholder="e.g. iPhone 15, RTX 4090, 50 4K TV" class="input" />
      <button class="btn primary" (click)="submit()" [disabled]="loading">{{ loading ? 'Adding…' : 'Add' }}</button>
    </div>
    <p style="color:var(--muted);margin-top:8px;">Tip: try “RTX 4090” for a rich example.
  `,
  styles: [`.input{flex:1;padding:14px;border-radius:12px;border:1px solid \#e2e8f0;background:#fff;color:#111;outline:none;}`]
})
export class SearchComponent {
  @Output() add = new EventEmitter<string>();
  query = '';
  loading = false;
  submit() {
    const q = this.query.trim();
    if (!q) return;
    this.loading = true;
    this.add.emit(q);
    setTimeout(() => { this.loading = false; this.query = ''; }, 200); // UX
  }
}

