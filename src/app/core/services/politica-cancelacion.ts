import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

/** Códigos de motivo que acepta el backend (enum MotivoCancelacion). */
export type CodigoMotivo = 'VIAJE' | 'SALUD' | 'TRABAJO' | 'OTRO';

/** Una opción de la lista de motivos, tal como la envía el backend. */
export interface MotivoCancelacion {
  codigo: CodigoMotivo;
  etiqueta: string;
  requiereDetalle: boolean;
}

/** Respuesta de GET /api/citas/politica-cancelacion (lo que ve el paciente). */
export interface PoliticaCancelacion {
  horasMinimas: number;
  motivos: MotivoCancelacion[];
}

/** Respuesta y cuerpo de /api/admin/politica-cancelacion. */
export interface PlazoCancelacion {
  horasMinimas: number;
}

/** Límites del plazo, iguales a los del Value Object PlazoCancelacion del backend. */
export const PLAZO_HORAS_MIN = 1;
export const PLAZO_HORAS_MAX = 720;

/**
 * CR-01: política de cancelación configurable.
 * El plazo y la lista de motivos vienen del backend; el frontend no los tiene quemados.
 */
@Injectable({
  providedIn: 'root',
})
export class PoliticaCancelacionService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = environment.apiUrl;

  /** Paciente: plazo vigente y motivos que puede elegir. */
  obtenerPolitica(): Observable<PoliticaCancelacion> {
    return this.http.get<PoliticaCancelacion>(`${this.apiUrl}/citas/politica-cancelacion`);
  }

  /** Administrador: plazo vigente. */
  obtenerPlazo(): Observable<PlazoCancelacion> {
    return this.http.get<PlazoCancelacion>(`${this.apiUrl}/admin/politica-cancelacion`);
  }

  /** Administrador: cambia el plazo. Aplica de inmediato en el backend. */
  actualizarPlazo(horasMinimas: number): Observable<PlazoCancelacion> {
    return this.http.put<PlazoCancelacion>(`${this.apiUrl}/admin/politica-cancelacion`, {
      horasMinimas,
    });
  }
}