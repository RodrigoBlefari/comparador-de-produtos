import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/guards/auth.guard';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="login">
      <h2 class="login__title">Admin Login</h2>
      <div class="login__panel">
        <p class="login__hint">Apenas clique em Entrar para simular autenticação.</p>
        <button class="btn btn--primary" (click)="enter()">Entrar</button>
      </div>
    </div>
  `,
  styleUrls: ['./login.component.scss']
})
export class LoginComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  enter() {
    this.auth.login();
    this.router.navigateByUrl('/admin/products');
  }
}
