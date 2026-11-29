import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { authInterceptor } from './auth.interceptor';
import { environment } from '../../../environments/environment';

function jwt(exp: number): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '');
  return `${b64({ alg: 'RS256' })}.${b64({ exp })}.firma`;
}

describe('authInterceptor', () => {
  let http: HttpClient;
  let controller: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting()
      ]
    });
    http = TestBed.inject(HttpClient);
    controller = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    controller.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('agrega el Bearer a las peticiones al backend', () => {
    const token = jwt(Math.floor(Date.now() / 1000) + 300);
    localStorage.setItem('auth_token', token);

    http.get(`${environment.apiUrl}/citas`).subscribe();

    const req = controller.expectOne(`${environment.apiUrl}/citas`);
    expect(req.request.headers.get('Authorization')).toBe(`Bearer ${token}`);
    req.flush([]);
  });

  it('no agrega el Bearer a peticiones fuera del backend (por ejemplo Keycloak)', () => {
    localStorage.setItem('auth_token', jwt(Math.floor(Date.now() / 1000) + 300));
    const url = `${environment.keycloak.url}/realms/${environment.keycloak.realm}/protocol/openid-connect/token`;

    http.post(url, {}).subscribe();

    const req = controller.expectOne(url);
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({});
  });

  it('envía la petición sin Authorization si no hay sesión', () => {
    http.get(`${environment.apiUrl}/medicos`).subscribe();

    const req = controller.expectOne(`${environment.apiUrl}/medicos`);
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush([]);
  });

  it('renueva el token vencido antes de llamar al backend', () => {
    localStorage.setItem('auth_token', jwt(Math.floor(Date.now() / 1000) - 60));
    localStorage.setItem('auth_refresh_token', 'refresh');
    const nuevo = jwt(Math.floor(Date.now() / 1000) + 300);

    http.get(`${environment.apiUrl}/citas`).subscribe();

    const refresco = controller.expectOne((r) => r.url.endsWith('/openid-connect/token'));
    refresco.flush({ access_token: nuevo, refresh_token: 'refresh2', expires_in: 300 });

    const req = controller.expectOne(`${environment.apiUrl}/citas`);
    expect(req.request.headers.get('Authorization')).toBe(`Bearer ${nuevo}`);
    req.flush([]);
  });
});
