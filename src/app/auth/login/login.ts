import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink, Router } from '@angular/router';
import { Auth } from '../../core/services/auth';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  styleUrl: './login.css',
  templateUrl: './login.html',
})
export class Login {
  loginForm: FormGroup;
  showPassword = false;
  mensajeExito = signal('');
  mensajeError = signal('');
  cargando = signal(false);

  constructor(
    private fb: FormBuilder,
    private auth: Auth,
    private router: Router
  ) {
    this.loginForm = this.fb.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required]],
      rememberMe: [false],
    });
  }

  togglePasswordVisibility(): void {
    this.showPassword = !this.showPassword;
  }


  onSubmit(): void {
    this.mensajeExito.set('');
    this.mensajeError.set('');

    if (this.loginForm.invalid) {
      this.loginForm.markAllAsTouched();
      return;
    }

    const request = {
      email: this.loginForm.get('email')?.value,
      password: this.loginForm.get('password')?.value,
    };
    const rememberMe = this.loginForm.get('rememberMe')?.value ?? false;

    this.cargando.set(true);
    this.auth.login(request, rememberMe).subscribe({
      next: () => {
        this.cargando.set(false);
        this.mensajeExito.set('Sesión iniciada correctamente');
        setTimeout(() => this.router.navigate([this.rutaSegunRol()], { replaceUrl: true }), 1000);
      },
      error: (error) => {
        this.cargando.set(false);
        this.mensajeError.set(mensajeDeErrorLogin(error));
      }
    });
  }

  private rutaSegunRol(): string {
    switch (this.auth.getRole()) {
      case 'ADMIN': return '/admin/resumen';
      case 'AGENDADOR': return '/agendador/resumen';
      case 'MEDICO': return '/medico';
      case 'THERAPIST': return '/terapista/historial';
      default: return '/';
    }
  }
}

/** Traduce el error de Keycloak a un mensaje claro para la persona usuaria. */
export function mensajeDeErrorLogin(error: { status?: number; error?: { error?: string } }): string {
  if (error.status === 401 || error.error?.error === 'invalid_grant') {
    return 'Correo o contraseña incorrectos.';
  }
  if (error.status === 0 || error.status === 502 || error.status === 503 || error.status === 504) {
    return 'El servidor de autenticación está iniciando. Espera un par de minutos e inténtalo de nuevo.';
  }
  return 'Ocurrió un error durante el inicio de sesión. Inténtalo de nuevo.';
}
