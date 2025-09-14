import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SearchComponent } from './features/search/search.component';
import { ListComponent } from './features/list/list.component';
import { CompareComponent } from './features/compare/compare.component';
import { ThemeService } from './core/services/theme.service';
import { ThemeSwitcherComponent } from './shared/theme-switcher/theme-switcher.component';
import { ProductFacade } from './core/state/product.facade';
import { ResilienceService } from './core/services/resilience.service';
import { RouterLink, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterOutlet, SearchComponent, ListComponent, CompareComponent, ThemeSwitcherComponent],
  providers: [ProductFacade, ThemeService],
  template: `
    <header class="app-header">
      <div class="header-bar">
        <div class="brand">
          <span class="logo">SC</span>
          <h1>Smart Compare</h1>
        </div>
        <div class="header-actions">
          <theme-switcher></theme-switcher>
          <a class="header-link" routerLink="/admin/products" title="Admin CRUD">Admin</a>
        </div>
      </div>
      <p class="tagline">Compare anything with AI — fast, clean and reliable.</p>
    </header>
    <main class="container">
      <router-outlet></router-outlet>
      <div *ngIf="resilience.mockMode()" class="panel" style="border:1px dashed rgba(255,255,255,0.25);background:rgba(255,255,255,0.04)">
        <span class="badge" style="background:linear-gradient(90deg,#ffd36b,#ff9d6b)">Resilience mode</span>
        Using mock data because the API is unavailable or you are offline.
      </div>
      <section class="panel">
        <search (add)="onAdd($event)"></search>
      </section>
      <section class="panel">
        <list [products]="facade.products()" [selectedIds]="facade.selectedIds()"
              (toggle)="facade.toggleSelect($event)" (remove)="facade.remove($event)"></list>
      </section>
      <section class="panel">
        <compare [products]="facade.selectedProducts()" [onlyCommon]="onlyCommon()" (onlyCommonChange)="onlyCommon.set($event)"></compare>
      </section>
    </main>
  `
})
export class AppComponent {
  onlyCommon = signal<boolean>(false);
  constructor(public facade: ProductFacade, public resilience: ResilienceService, theme: ThemeService) {
    theme.init();
  }
  onAdd(query: string) { this.facade.add(query); }
}
