import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter, Routes, withInMemoryScrolling } from '@angular/router';
import { AppComponent } from './app/app.component';
import { AuthGuard } from './app/core/guards/auth.guard';
import { ProductsListComponent } from './app/features/products-crud/products-list.component';
import { ProductFormComponent } from './app/features/products-crud/product-form.component';
import { LoginComponent } from './app/features/products-crud/login.component';

const routes: Routes = [
  {
    path: 'admin',
    children: [
      { path: 'login', component: LoginComponent },
      {
        path: 'products',
        canActivate: [AuthGuard],
        children: [
          { path: '', component: ProductsListComponent },
          { path: 'new', component: ProductFormComponent },
          { path: ':id', component: ProductFormComponent },
        ],
      },
      { path: '', pathMatch: 'full', redirectTo: 'products' },
    ],
  },
];

bootstrapApplication(AppComponent, {
  providers: [
    provideHttpClient(),
    provideRouter(routes, withInMemoryScrolling({ scrollPositionRestoration: 'enabled' })),
  ],
}).catch(err => console.error(err));
