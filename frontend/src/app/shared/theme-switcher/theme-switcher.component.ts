import { Component, EventEmitter, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ThemeService, ThemeName } from '../../core/services/theme.service';

@Component({
  selector: 'theme-switcher',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="theme-switcher">
      <label for="themeSel">Tema:</label>
      <select id="themeSel" [value]="svc.current()" (change)="onChange($event)">
        <option value="aurora">Aurora (padrão)</option>
        <option value="minimal-light">Minimal Light</option>
        <option value="dark-pro">Dark Pro</option>
        <option value="sunrise">Sunrise</option>
        <option value="contrast">Alto Contraste</option>
      </select>
    </div>
  `,
  styles: [`
    .theme-switcher { display:flex; align-items:center; gap:8px; color: var(--muted); }
    select { background: rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.15);
             color: var(--text); border-radius:10px; padding:6px 10px; }
  `]
})
export class ThemeSwitcherComponent {
  svc = inject(ThemeService);
  @Output() changed = new EventEmitter<ThemeName>();
  onChange(e: Event) {
    const value = (e.target as HTMLSelectElement).value as ThemeName;
    this.svc.set(value);
    this.changed.emit(value);
  }
}

