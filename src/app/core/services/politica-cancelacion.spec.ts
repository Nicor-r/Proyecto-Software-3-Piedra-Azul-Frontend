import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PoliticaCancelacionService } from './politica-cancelacion';
import { environment } from '../../../environments/environment';

describe('PoliticaCancelacionService', () => {
  const API = environment.apiUrl;
  let service: PoliticaCancelacionService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(PoliticaCancelacionService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('obtenerPolitica hace GET a /citas/politica-cancelacion y devuelve plazo y motivos', () => {
    service.obtenerPolitica().subscribe((politica) => {
      expect(politica.horasMinimas).toBe(24);
      expect(politica.motivos.length).toBe(2);
      expect(politica.motivos[1].requiereDetalle).toBe(true);
    });

    const req = httpMock.expectOne(`${API}/citas/politica-cancelacion`);
    expect(req.request.method).toBe('GET');
    req.flush({
      horasMinimas: 24,
      motivos: [
        { codigo: 'VIAJE', etiqueta: 'Viaje', requiereDetalle: false },
        { codigo: 'OTRO', etiqueta: 'Otro', requiereDetalle: true },
      ],
    });
  });

  it('obtenerPlazo hace GET a /admin/politica-cancelacion', () => {
    service.obtenerPlazo().subscribe((plazo) => {
      expect(plazo.horasMinimas).toBe(48);
    });

    const req = httpMock.expectOne(`${API}/admin/politica-cancelacion`);
    expect(req.request.method).toBe('GET');
    req.flush({ horasMinimas: 48 });
  });

  it('actualizarPlazo hace PUT a /admin/politica-cancelacion con las horas en el cuerpo', () => {
    service.actualizarPlazo(72).subscribe((plazo) => {
      expect(plazo.horasMinimas).toBe(72);
    });

    const req = httpMock.expectOne(`${API}/admin/politica-cancelacion`);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ horasMinimas: 72 });
    req.flush({ horasMinimas: 72 });
  });
});