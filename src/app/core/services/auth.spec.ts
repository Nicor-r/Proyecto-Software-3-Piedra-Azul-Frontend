import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Auth } from './auth';
import { environment } from '../../../environments/environment';

const TOKEN_URL =
  `${environment.keycloak.url}/realms/${environment.keycloak.realm}/protocol/openid-connect/token`;
const LOGOUT_URL =
  `${environment.keycloak.url}/realms/${environment.keycloak.realm}/protocol/openid-connect/logout`;

/** Construye un JWT sin firma real: el front solo lee el payload. */
function crearJwt(payload: Record<string, unknown>): string {
  const codificar = (obj: unknown) =>
    btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${codificar({ alg: 'RS256' })}.${codificar(payload)}.firma`;
}

function jwtVigente(roles: string[], extra: Record<string, unknown> = {}): string {
  return crearJwt({
    exp: Math.floor(Date.now() / 1000) + 300,
    email: 'usuario@piedrazul.com',
    realm_access: { roles },
    ...extra
  });
}

describe('Auth (Keycloak)', () => {
  let service: Auth;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    service = TestBed.inject(Auth);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('login envía las credenciales al endpoint de token de Keycloak', () => {
    service.login({ email: 'admin@piedrazul.com', password: 'clave' }, false).subscribe();

    const req = http.expectOne(TOKEN_URL);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.get('grant_type')).toBe('password');
    expect(req.request.body.get('client_id')).toBe(environment.keycloak.clientId);
    expect(req.request.body.get('username')).toBe('admin@piedrazul.com');
    expect(req.request.body.get('password')).toBe('clave');
    req.flush({ access_token: jwtVigente(['ADMIN']), refresh_token: 'r', expires_in: 300 });
  });

  it('guarda los tokens en sessionStorage si no se marca "Recordarme"', () => {
    const token = jwtVigente(['ADMIN']);
    service.login({ email: 'a@a.com', password: 'x' }, false).subscribe();
    http.expectOne(TOKEN_URL).flush({ access_token: token, refresh_token: 'r', expires_in: 300 });

    expect(sessionStorage.getItem('auth_token')).toBe(token);
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(service.isLoggedIn()).toBe(true);
  });

  it('guarda los tokens en localStorage si se marca "Recordarme"', () => {
    const token = jwtVigente(['ADMIN']);
    service.login({ email: 'a@a.com', password: 'x' }, true).subscribe();
    http.expectOne(TOKEN_URL).flush({ access_token: token, refresh_token: 'r', expires_in: 300 });

    expect(localStorage.getItem('auth_token')).toBe(token);
    expect(sessionStorage.getItem('auth_token')).toBeNull();
  });

  it('lee el rol de realm_access.roles y respeta la prioridad', () => {
    localStorage.setItem('auth_token', jwtVigente(['offline_access', 'MEDICO', 'ADMIN']));
    expect(service.getRole()).toBe('ADMIN');
    expect(service.isAdmin()).toBe(true);
    expect(service.isMedico()).toBe(false);
  });

  it('reconoce cada rol del realm', () => {
    const casos: [string, () => boolean][] = [
      ['AGENDADOR', () => service.isAgendador()],
      ['MEDICO', () => service.isMedico()],
      ['THERAPIST', () => service.isTherapist()],
      ['PATIENT', () => service.isPaciente()]
    ];
    for (const [rol, esRol] of casos) {
      localStorage.setItem('auth_token', jwtVigente([rol]));
      expect(esRol()).toBe(true);
    }
  });

  it('getRole devuelve null sin sesión o con un rol desconocido', () => {
    expect(service.getRole()).toBeNull();
    localStorage.setItem('auth_token', jwtVigente(['otro-rol']));
    expect(service.getRole()).toBeNull();
  });

  it('getUserEmail usa el claim email (no el sub, que en Keycloak es un UUID)', () => {
    localStorage.setItem('auth_token', jwtVigente(['PATIENT'], { sub: 'uuid-1234' }));
    expect(service.getUserEmail()).toBe('usuario@piedrazul.com');
  });

  it('un token vencido sin refresh token no cuenta como sesión', () => {
    localStorage.setItem('auth_token', crearJwt({ exp: Math.floor(Date.now() / 1000) - 60 }));
    expect(service.isLoggedIn()).toBe(false);
  });

  it('un token vencido con refresh token sí permite continuar (se renovará)', () => {
    localStorage.setItem('auth_token', crearJwt({ exp: Math.floor(Date.now() / 1000) - 60 }));
    localStorage.setItem('auth_refresh_token', 'r');
    expect(service.isLoggedIn()).toBe(true);
  });

  it('getValidToken devuelve el token actual si sigue vigente', () => {
    const token = jwtVigente(['ADMIN']);
    localStorage.setItem('auth_token', token);
    let resultado: string | null = null;
    service.getValidToken().subscribe((t) => (resultado = t));
    expect(resultado).toBe(token);
  });

  it('getValidToken renueva el token vencido con el refresh token', () => {
    localStorage.setItem('auth_token', crearJwt({ exp: Math.floor(Date.now() / 1000) - 60 }));
    localStorage.setItem('auth_refresh_token', 'refresh-viejo');
    const nuevo = jwtVigente(['ADMIN']);

    let resultado: string | null = null;
    service.getValidToken().subscribe((t) => (resultado = t));

    const req = http.expectOne(TOKEN_URL);
    expect(req.request.body.get('grant_type')).toBe('refresh_token');
    expect(req.request.body.get('refresh_token')).toBe('refresh-viejo');
    req.flush({ access_token: nuevo, refresh_token: 'refresh-nuevo', expires_in: 300 });

    expect(resultado).toBe(nuevo);
    expect(localStorage.getItem('auth_token')).toBe(nuevo);
    expect(localStorage.getItem('auth_refresh_token')).toBe('refresh-nuevo');
  });

  it('getValidToken cierra la sesión si la renovación falla', () => {
    localStorage.setItem('auth_token', crearJwt({ exp: Math.floor(Date.now() / 1000) - 60 }));
    localStorage.setItem('auth_refresh_token', 'refresh-caducado');

    let resultado: string | null = 'pendiente';
    service.getValidToken().subscribe((t) => (resultado = t));
    http.expectOne(TOKEN_URL).flush({ error: 'invalid_grant' }, { status: 400, statusText: 'Bad Request' });
    http.expectOne(LOGOUT_URL).flush({});

    expect(resultado).toBeNull();
    expect(localStorage.getItem('auth_token')).toBeNull();
  });

  it('logout borra los tokens y cierra la sesión en Keycloak', () => {
    localStorage.setItem('auth_token', jwtVigente(['ADMIN']));
    localStorage.setItem('auth_refresh_token', 'r');

    service.logout();

    const req = http.expectOne(LOGOUT_URL);
    expect(req.request.body.get('refresh_token')).toBe('r');
    req.flush({});
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('auth_refresh_token')).toBeNull();
    expect(service.isLoggedIn()).toBe(false);
  });
});
