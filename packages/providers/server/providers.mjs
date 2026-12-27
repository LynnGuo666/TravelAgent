import { providerAvailability } from './providers/status.mjs';
export { providerAvailability };

// Each MCP call owns its credentials. Never mutate process.env for concurrent users.
export function createRequestProviders(credentials = {}) {
  const key = (name, envName) => credentials[name] || process.env[envName];
  const runner = async (binary, args) => {
    const { runCli } = await import('./ota/run-cli.mjs');
    return runCli(binary, args, { credentials });
  };
  return {
    providerAvailability: () => providerAvailability(credentials),
    searchDidaHotels: async (...args) => key('dida', 'DIDA_API_KEY') ? (await import('./providers/dida.mjs')).searchDidaHotels(...args, key('dida', 'DIDA_API_KEY')) : [],
    searchDuffelFlights: async (...args) => key('duffel', 'DUFFEL_API_KEY') ? (await import('./providers/duffel.mjs')).searchDuffelFlights(...args, key('duffel', 'DUFFEL_API_KEY')) : [],
    searchFlyaiTransport: async (kind, from, to, day, filters) => (await import('./providers/ota.mjs'))
      .searchFlyaiTransport(kind, from, to, day, runner, filters),
    searchTuniuTransport: async (kind, from, to, day, filters) => (await import('./providers/ota.mjs'))
      .searchTuniuTransport(kind, from, to, day, runner, Boolean(key('tuniu', 'TUNIU_API_KEY')), filters),
    searchAttractionProducts: async (city, places, sources, onFailure) => (await import('./providers/ota.mjs'))
      .searchAttractionProducts(city, places, runner, Boolean(key('tuniu', 'TUNIU_API_KEY')), sources, onFailure),
    searchRailTickets: async (...args) => (await import('./providers/rail12306.mjs')).searchRailTickets(...args),
  };
}
