import { Injectable, inject } from '@angular/core';
import { CanActivateFn } from '@angular/router';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly KEY = 'admin_auth';
  isAuthenticated(): boolean {
    try { return localStorage.getItem(this.KEY) === '1'; } catch { return false; }
  }
  login() { try { localStorage.setItem(this.KEY, '1'); } catch {} }
  logout() { try { localStorage.removeItem(this.KEY); } catch {} }
}

export const AuthGuard: CanActivateFn = () => inject(AuthService).isAuthenticated();
