import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { switchMap } from 'rxjs/operators';
import { environment } from '../../../environments/environment';
import { Auth } from '../services/auth';

/**
 * Agrega el token de Keycloak (Bearer) solo a las peticiones al backend de la
 * aplicación; nunca a Keycloak ni a terceros. Si el token expiró, lo renueva
 * antes de enviar la petición.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(environment.apiUrl)) {
    return next(req);
  }

  const authService = inject(Auth);

  return authService.getValidToken().pipe(
    switchMap((token) =>
      next(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req)
    )
  );
};
