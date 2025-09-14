import { Injectable, signal } from '@angular/core';

export type ThemeName = 'aurora' | 'minimal-light' | 'dark-pro' | 'sunrise' | 'contrast';
const THEME_STORAGE_KEY = 'comparador-theme-v1';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  current = signal<ThemeName>(this.load());

  private load(): ThemeName {
    const t = (localStorage.getItem(THEME_STORAGE_KEY) as ThemeName | null) || 'aurora';
    return t;
  }

  private applyToDom(name: ThemeName) {
    const root = document.documentElement;
    // Remove antigas
    root.classList.remove('theme-aurora','theme-minimal-light','theme-dark-pro','theme-sunrise','theme-contrast');
    // Adiciona atual
    root.classList.add(`theme-${name}`);
  }

  init() {
    this.applyToDom(this.current());
  }

  set(name: ThemeName) {
    this.current.set(name);
    localStorage.setItem(THEME_STORAGE_KEY, name);
    this.applyToDom(name);
  }
}

