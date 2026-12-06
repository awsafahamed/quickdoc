import { sign } from 'jsonwebtoken';
import { AccountThrottlerGuard } from '../src/common/account-throttler.guard';

describe('AccountThrottlerGuard tracker', () => {
  const guard = Object.create(AccountThrottlerGuard.prototype) as { getTracker(req: unknown): Promise<string> };
  const previous = process.env.JWT_SECRET;
  beforeAll(() => { process.env.JWT_SECRET = 'x'.repeat(40); });
  afterAll(() => { process.env.JWT_SECRET = previous; });

  it('keys signed-in users by account', async () => {
    const token = sign({ sub: 'user-1' }, process.env.JWT_SECRET!);
    await expect(guard.getTracker({ headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1' })).resolves.toBe('user:user-1');
  });
  it('ignores forged tokens and uses the IP', async () => {
    const forged = sign({ sub: 'user-1' }, 'another-secret-another-secret-another');
    await expect(guard.getTracker({ headers: { authorization: `Bearer ${forged}` }, ip: '1.1.1.1' })).resolves.toBe('1.1.1.1');
  });
  it('uses the IP when anonymous', async () => {
    await expect(guard.getTracker({ headers: {}, ips: [], ip: '2.2.2.2' })).resolves.toBe('2.2.2.2');
  });
});
