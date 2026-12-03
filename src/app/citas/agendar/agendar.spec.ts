import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { Observable, of, throwError } from 'rxjs';
import { AgendarCita } from './agendar';
import { Cita, CitasService, Doctor, Franja } from '../../core/services/citas';
import { provideToastr } from '@iqx-limited/ngx-toastr';

describe('AgendarCita', () => {
  let component: AgendarCita;
  let fixture: ComponentFixture<AgendarCita>;
  let mockCitasService: {
    obtenerDoctores: () => Observable<Doctor[]>;
    obtenerFranjasDisponibles: () => Observable<Franja[]>;
    agendarCita: () => Observable<Cita>;
  };

  beforeEach(async () => {
    mockCitasService = {
      obtenerDoctores: () => of([
        { id: 'doc-1', nombre: 'Dra. Ana Martinez', activo: true },
        { id: 'doc-3', nombre: 'Dra. Inactiva', activo: false }
      ]),
      obtenerFranjasDisponibles: () => of([]),
      agendarCita: () => of({} as Cita),
    };

    await TestBed.configureTestingModule({
      imports: [AgendarCita],
      providers: [
        provideHttpClient(),
        provideRouter([]),
        provideToastr(),
        { provide: CitasService, useValue: mockCitasService }
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AgendarCita);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create and load active doctors', () => {
    expect(component).toBeTruthy();
    expect(component.medicos().length).toBe(1);
    expect(component.medicos()[0].id).toBe('doc-1');
  });

  it('muestra en pantalla el mensaje HTTP 400 del backend al fallar confirmarCita', async () => {
    const mensajeBackend = 'El paciente ya tiene el límite de 2 citas activas permitidas';
    mockCitasService.obtenerFranjasDisponibles = () => of([{ hora: '09:00:00', disponible: true }]);
    mockCitasService.agendarCita = () =>
      throwError(() => new HttpErrorResponse({ status: 400, error: { message: mensajeBackend } }));

    component.elegirMedico({ id: 'doc-1', nombre: 'Dra. Ana Martinez', activo: true });
    component.elegirFecha('2026-12-10');
    component.seleccionarFranja({ hora: '09:00:00', disponible: true });

    component.confirmarCita();
    await Promise.resolve();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.mensajeError()).toBe(mensajeBackend);
    const alerta = fixture.nativeElement.querySelector('.alerta--error');
    expect(alerta?.textContent).toContain(mensajeBackend);
  });

  it('muestra en pantalla el mensaje HTTP 409 Conflict de CR-05 al fallar confirmarCita', async () => {
    const mensajeConflict = 'El paciente ya tiene el límite de 2 citas activas permitidas';
    mockCitasService.obtenerFranjasDisponibles = () => of([{ hora: '10:00:00', disponible: true }]);
    mockCitasService.agendarCita = () =>
      throwError(() => new HttpErrorResponse({ status: 409, error: { message: mensajeConflict } }));

    component.elegirMedico({ id: 'doc-1', nombre: 'Dra. Ana Martinez', activo: true });
    component.elegirFecha('2026-12-10');
    component.seleccionarFranja({ hora: '10:00:00', disponible: true });

    component.confirmarCita();
    await Promise.resolve();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.mensajeError()).toBe(mensajeConflict);
    const alerta = fixture.nativeElement.querySelector('.alerta--error');
    expect(alerta?.textContent).toContain(mensajeConflict);
  });
});
