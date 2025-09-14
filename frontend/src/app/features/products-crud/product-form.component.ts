import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { CatalogFacade } from '../../core/state/catalog.facade';

@Component({
  selector: 'app-product-form',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  template: `
    <div class="form">
      <div class="form__header">
        <h2 class="form__title">{{ isEdit() ? 'Editar' : 'Novo' }} Produto</h2>
      </div>

      <form class="form__body" [formGroup]="fg" (ngSubmit)="onSubmit()">
        <div class="form__row">
          <label class="form__label">Nome</label>
          <input class="form__input" formControlName="name" placeholder="Nome do produto" />
          <div class="form__error" *ngIf="fg.get('name')?.invalid && fg.get('name')?.touched">Informe o nome.</div>
        </div>

        <div class="form__row">
          <label class="form__label">Categoria</label>
          <input class="form__input" formControlName="category" placeholder="Categoria" />
          <div class="form__error" *ngIf="fg.get('category')?.invalid && fg.get('category')?.touched">Informe a categoria.</div>
        </div>

        <div class="form__row">
          <label class="form__label">Descrição</label>
          <textarea class="form__textarea" rows="4" formControlName="description" placeholder="Descrição"></textarea>
        </div>

        <div class="form__actions">
          <button class="btn btn--primary" type="submit" [disabled]="fg.invalid || loading()">{{ isEdit() ? 'Salvar' : 'Criar' }}</button>
          <button class="btn btn--ghost" type="button" (click)="goBack()">Cancelar</button>
        </div>
      </form>
    </div>
  `,
  styleUrls: ['./product-form.component.scss']
})
export class ProductFormComponent implements OnInit {
  private fb = inject(FormBuilder);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private facade = inject(CatalogFacade);

  id = signal<string | null>(null);
  isEdit = computed(() => !!this.id());
  loading = signal<boolean>(false);

  fg = this.fb.group({
    name: ['', Validators.required],
    category: ['', Validators.required],
    description: [''],
  });

  async ngOnInit() {
    const id = this.route.snapshot.paramMap.get('id');
    if (id && id !== 'new') {
      this.id.set(id);
      try {
        const it = await this.facade.get(id);
        this.fg.patchValue({ name: it.name, category: it.category, description: it.description || '' });
      } catch {}
    }
  }

  async onSubmit() {
    if (this.fg.invalid) { this.fg.markAllAsTouched(); return; }
    this.loading.set(true);
    const value = this.fg.getRawValue();
    try {
      if (this.isEdit()) {
        await this.facade.update(this.id()!, value);
      } else {
        await this.facade.create(value as any);
      }
      this.goBack();
    } finally {
      this.loading.set(false);
    }
  }

  goBack() { this.router.navigateByUrl('/admin/products'); }
}
