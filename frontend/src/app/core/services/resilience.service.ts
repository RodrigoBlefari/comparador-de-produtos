import { Injectable, Signal, computed, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ResilienceService {
  private _mockMode = signal<boolean>(false);
  private _online = signal<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

  readonly mockMode: Signal<boolean> = this._mockMode.asReadonly();
  readonly online: Signal<boolean> = this._online.asReadonly();

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this._online.set(true));
      window.addEventListener('offline', () => this._online.set(false));
    }
  }

  enableMockMode() { this._mockMode.set(true); }
  disableMockMode() { this._mockMode.set(false); }
}

