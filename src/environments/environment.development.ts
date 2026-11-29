// Desarrollo (ng serve / ng test): backend y Keycloak locales.
export const environment = {
  apiUrl: 'http://localhost:8080/api',
  keycloak: {
    url: 'http://localhost:8180',
    realm: 'piedrazul',
    clientId: 'piedrazul-api'
  }
};
