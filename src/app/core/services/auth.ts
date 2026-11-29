import { Injectable, inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';
import { catchError, finalize, map, shareReplay, tap } from 'rxjs/operators';
import { environment } from '../../../environments/environment';


export interface RegisterRequest {
  nombreCompleto: string;
  email: string;
  numeroIdentificacion: string;
  numeroTelefonico: string;
  password: string;
  confirmPassword: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

/** Respuesta del endpoint de token de Keycloak (solo los campos que usamos). */
export interface KeycloakTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

/** Roles definidos en el realm de Keycloak. */
export type Rol = 'ADMIN' | 'AGENDADOR' | 'MEDICO' | 'THERAPIST' | 'PATIENT';

/** Si hay varios roles en el token, se toma el primero de esta lista. */
const PRIORIDAD_ROLES: Rol[] = ['ADMIN', 'AGENDADOR', 'MEDICO', 'THERAPIST', 'PATIENT'];

const TOKEN_KEY = 'auth_token';
const REFRESH_KEY = 'auth_refresh_token';

/** Segundos de margen antes de la expiración para considerar el token vencido. */
const MARGEN_EXPIRACION_SEGUNDOS = 15;

@Injectable({
  providedIn: 'root'
})
export class Auth {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly apiUrl = `${environment.apiUrl}/auth`;
  private readonly keycloakOidcUrl =
    `${environment.keycloak.url}/realms/${environment.keycloak.realm}/protocol/openid-connect`;

  /** Renovación en curso: varias peticiones simultáneas comparten una sola. */
  private renovacion$: Observable<string> | null = null;

  register(request: RegisterRequest): Observable<void> {
    return this.http.post<void>(
      `${this.apiUrl}/register`,
      request
    );
  }

  /**
   * Inicia sesión contra Keycloak (grant "password" del cliente público
   * piedrazul-api). El backend ya no emite tokens: solo valida los de Keycloak.
   */
  login(request: LoginRequest, rememberMe: boolean): Observable<KeycloakTokenResponse> {
    const body = new HttpParams()
      .set('grant_type', 'password')
      .set('client_id', environment.keycloak.clientId)
      .set('username', request.email)
      .set('password', request.password);

    return this.http.post<KeycloakTokenResponse>(`${this.keycloakOidcUrl}/token`, body).pipe(
      tap((response) => this.guardarTokens(response, rememberMe))
    );
  }

  /** Pide un access token nuevo a Keycloak con el refresh token guardado. */
  refresh(): Observable<string> {
    const refreshToken = this.getRefreshToken();
    if (!refreshToken) {
      return throwError(() => new Error('No hay refresh token'));
    }

    if (!this.renovacion$) {
      const body = new HttpParams()
        .set('grant_type', 'refresh_token')
        .set('client_id', environment.keycloak.clientId)
        .set('refresh_token', refreshToken);

      this.renovacion$ = this.http.post<KeycloakTokenResponse>(`${this.keycloakOidcUrl}/token`, body).pipe(
        tap((response) => this.guardarTokens(response, this.usaLocalStorage())),
        map((response) => response.access_token),
        finalize(() => { this.renovacion$ = null; }),
        shareReplay(1)
      );
    }
    return this.renovacion$;
  }

  /**
   * Devuelve un access token vigente: el actual si no ha expirado o uno nuevo
   * obtenido con el refresh token. Si no se puede, cierra la sesión y devuelve null.
   */
  getValidToken(): Observable<string | null> {
    const token = this.getToken();
    if (!token) {
      return of(null);
    }
    if (!this.estaExpirado(token)) {
      return of(token);
    }
    if (!this.getRefreshToken()) {
      this.logout();
      return of(null);
    }
    return this.refresh().pipe(
      catchError(() => {
        this.logout();
        return of(null);
      })
    );
  }

  logout(): void {
    if (!this.isBrowser) {
      return;
    }

    // Se avisa a Keycloak para que cierre también la sesión del servidor (sin esperar respuesta).
    const refreshToken = this.getRefreshToken();
    if (refreshToken) {
      const body = new HttpParams()
        .set('client_id', environment.keycloak.clientId)
        .set('refresh_token', refreshToken);
      this.http.post(`${this.keycloakOidcUrl}/logout`, body).subscribe({ error: () => { /* ya se cerró localmente */ } });
    }

    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
  }

  getToken(): string | null {
    if (!this.isBrowser) {
      return null;
    }
    return localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY);
  }

  private getRefreshToken(): string | null {
    if (!this.isBrowser) {
      return null;
    }
    return localStorage.getItem(REFRESH_KEY) ?? sessionStorage.getItem(REFRESH_KEY);
  }

  /** Hay sesión si existe un token vigente o se puede renovar con el refresh token. */
  isLoggedIn(): boolean {
    const token = this.getToken();
    if (token === null) {
      return false;
    }
    return !this.estaExpirado(token) || this.getRefreshToken() !== null;
  }

  /** Roles que Keycloak puso en el token (`realm_access.roles`). */
  getRoles(): string[] {
    const claims = this.decodeToken();
    const realmAccess = claims?.['realm_access'] as { roles?: unknown } | undefined;
    const roles = realmAccess?.roles;
    return Array.isArray(roles) ? roles.filter((r): r is string => typeof r === 'string') : [];
  }

  /** Rol principal del usuario o null si no hay sesión o no tiene un rol conocido. */
  getRole(): Rol | null {
    const roles = this.getRoles();
    return PRIORIDAD_ROLES.find((rol) => roles.includes(rol)) ?? null;
  }

  isAdmin(): boolean {
    return this.getRole() === 'ADMIN';
  }

  isAgendador(): boolean {
    return this.getRole() === 'AGENDADOR';
  }

  isMedico(): boolean {
    return this.getRole() === 'MEDICO';
  }

  isTherapist(): boolean {
    return this.getRole() === 'THERAPIST';
  }

  isPaciente(): boolean {
    return this.getRole() === 'PATIENT';
  }

  getUserEmail(): string | null {
    const claims = this.decodeToken();
    if (!claims) return null;
    return (claims['email'] as string) ?? (claims['preferred_username'] as string) ?? null;
  }

  private estaExpirado(token: string): boolean {
    const claims = this.decodificar(token);
    const exp = claims?.['exp'];
    if (typeof exp !== 'number') {
      return true;
    }
    return exp - MARGEN_EXPIRACION_SEGUNDOS <= Date.now() / 1000;
  }

  private decodeToken(): Record<string, unknown> | null {
    const token = this.getToken();
    return token ? this.decodificar(token) : null;
  }

  private decodificar(token: string): Record<string, unknown> | null {
    const partes = token.split('.');
    if (partes.length < 2) {
      return null;
    }

    try {
      const base64 = partes[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = decodeURIComponent(
        atob(base64)
          .split('')
          .map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'))
          .join('')
      );
      return JSON.parse(json);
    } catch {
      return null;
    }
  }

  private usaLocalStorage(): boolean {
    return this.isBrowser && localStorage.getItem(TOKEN_KEY) !== null;
  }

  private guardarTokens(response: KeycloakTokenResponse, rememberMe: boolean): void {
    if (!this.isBrowser) {
      return;
    }
    const storage = rememberMe ? localStorage : sessionStorage;
    const otro = rememberMe ? sessionStorage : localStorage;

    otro.removeItem(TOKEN_KEY);
    otro.removeItem(REFRESH_KEY);
    storage.setItem(TOKEN_KEY, response.access_token);
    if (response.refresh_token) {
      storage.setItem(REFRESH_KEY, response.refresh_token);
    }
  }
}
