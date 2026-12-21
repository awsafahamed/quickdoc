import { captureError, monitoringEnabled, scrubEvent } from '../src/monitoring';

describe('error monitoring', () => {
  it('is off and does nothing without SENTRY_DSN', () => {
    expect(monitoringEnabled()).toBe(false);
    expect(captureError(new Error('boom'))).toBeUndefined();
  });

  it('strips bodies, cookies, secrets, query strings and personal details before sending', () => {
    const event = scrubEvent({
      request: {
        url: 'https://api.example.com/api/v1/orders/abc/live?token=secret-jwt',
        query_string: 'token=secret-jwt',
        data: { deliveryPin: '123456', document: 'base64...' },
        cookies: { session: 'x' },
        headers: { Authorization: 'Bearer secret', Cookie: 'session=x', 'User-Agent': 'TabibiApp/1.0' },
      },
      user: { id: 'user-1', email: 'person@example.com', ip_address: '203.0.113.9' },
    });
    expect(event.request).toEqual({ url: 'https://api.example.com/api/v1/orders/abc/live', headers: { 'User-Agent': 'TabibiApp/1.0' } });
    expect(event.user).toEqual({ id: 'user-1' });
  });

  it('drops a user with no id entirely', () => {
    expect(scrubEvent({ user: { email: 'person@example.com' } }).user).toBeUndefined();
  });
});
