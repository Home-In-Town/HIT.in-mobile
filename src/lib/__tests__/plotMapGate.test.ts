// The gate behind every "Plot Map kholo" entry: plot project AND E1 200.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('../storage', () => ({ tokenStorage: { get: jest.fn(async () => null), set: jest.fn(), clear: jest.fn() } }));
import { plotMapAvailable, resetPlotMapGateCache } from '../plotMapGate';
import { PlotMapError } from '../plotMapApi';

beforeEach(() => resetPlotMapGateCache());

describe('plotMapAvailable', () => {
  it('plot project + 200 shows the entry', async () => {
    const f = jest.fn(async () => ({}));
    await expect(plotMapAvailable('green-valley', 'Residential Plot', null, f)).resolves.toBe(true);
    expect(f).toHaveBeenCalledWith('green-valley');
  });
  it('plot project + 404 hides it', async () => {
    const f = jest.fn(async () => { throw new PlotMapError('nf', 404, 'PLOTMAP_NOT_AVAILABLE', null, null); });
    await expect(plotMapAvailable('old-layout', 'Residential Plot', null, f)).resolves.toBe(false);
  });
  it('non-plot project never calls E1', async () => {
    const f = jest.fn(async () => ({}));
    await expect(plotMapAvailable('tower', 'Apartment', 'flat', f)).resolves.toBe(false);
    await expect(plotMapAvailable('landmark', 'Landmark Tower', null, f)).resolves.toBe(false);
    await expect(plotMapAvailable(undefined, 'Residential Plot', null, f)).resolves.toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it('caches per slug for the session (one call for many cards)', async () => {
    const f = jest.fn(async () => ({}));
    await Promise.all([1, 2, 3].map(() => plotMapAvailable('gv', 'Residential Plot', null, f)));
    await plotMapAvailable('gv', 'Residential Plot', null, f);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('a 404 is cached, a network error is retried next time', async () => {
    const nf = jest.fn(async () => { throw new PlotMapError('nf', 404, null, null, null); });
    await plotMapAvailable('a', 'Residential Plot', null, nf);
    await plotMapAvailable('a', 'Residential Plot', null, nf);
    expect(nf).toHaveBeenCalledTimes(1);
    const net = jest.fn(async () => { throw new PlotMapError('net', 0, 'NETWORK', null, null); });
    await plotMapAvailable('b', 'Residential Plot', null, net);
    await plotMapAvailable('b', 'Residential Plot', null, net);
    expect(net).toHaveBeenCalledTimes(2);
  });
});