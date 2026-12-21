import { ArgumentsHost, BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

const captureError = jest.fn();
jest.mock('../src/monitoring', () => ({ captureError: (...args: unknown[]) => captureError(...args) }));
// eslint-disable-next-line import/first
import { ReportErrorsFilter } from '../src/common/report-errors.filter';

function httpHost(request: Record<string, unknown>): ArgumentsHost {
  return { getType: () => 'http', switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({}) }) } as unknown as ArgumentsHost;
}

describe('ReportErrorsFilter', () => {
  const passOn = jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined);
  const filter = new ReportErrorsFilter();
  const request = { method: 'POST', path: '/api/v1/orders/1', route: { path: '/api/v1/orders/:id' }, user: { id: 'user-7' } };

  beforeEach(() => { captureError.mockClear(); passOn.mockClear(); });

  it('reports crashes with the route and account id, then lets Nest respond', () => {
    const crash = new TypeError('Cannot read properties of undefined');
    filter.catch(crash, httpHost(request));
    expect(captureError).toHaveBeenCalledWith(crash, { userId: 'user-7', method: 'POST', route: '/api/v1/orders/:id' });
    expect(passOn).toHaveBeenCalledTimes(1);
  });

  it('reports deliberate 5xx responses too', () => {
    filter.catch(new ServiceUnavailableException(), httpHost(request));
    expect(captureError).toHaveBeenCalledTimes(1);
  });

  it('does not report ordinary 4xx answers (bad input, not found)', () => {
    filter.catch(new BadRequestException('Phone number is required'), httpHost(request));
    filter.catch(new NotFoundException(), httpHost(request));
    expect(captureError).not.toHaveBeenCalled();
    expect(passOn).toHaveBeenCalledTimes(2);
  });
});
