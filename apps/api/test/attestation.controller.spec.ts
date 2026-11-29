import { BadRequestException } from '@nestjs/common';
import { AttestationController } from '../src/attestation/attestation.controller';
import { AttestationCatalogService } from '../src/attestation/attestation-catalog.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('AttestationController customer bookings', () => {
  const service = {
    code: 'degree',
    estimatedDays: 7,
    serviceFee: 180,
  };
  const quote = {
    serviceFee: 180,
    pickupDelivery: 15,
    returnDelivery: 15,
    expressFee: 0,
    tax: 10.5,
    total: 220.5,
    currency: 'LKR' as const,
    quoteId: 'quote-id',
    expiresAt: '2030-01-01T00:00:00.000Z',
  };
  const bookingDto = {
    serviceId: 'degree',
    agentId: '2c934451-c99d-46c9-9384-89baac116c34',
    pickupAddress: '10 Main Street, Colombo',
    returnAddress: '22 Park Road, Colombo',
    pickupDate: '2030-01-01',
    pickupSlot: '09:00-12:00',
    pickupDistanceKm: 5,
    returnDistanceKm: 5,
    express: false,
  };

  it('creates a customer-owned booking with a server-calculated quote and custody event', async () => {
    const createdBooking = {
      reference: 'AT-12345678',
      status: 'PICKUP_SCHEDULED',
      quotedTotal: 220.5,
    };
    const transaction = {
      attestationJob: {
        create: jest.fn().mockImplementation(({ data }: { data: { id: string } }) =>
          Promise.resolve({ ...createdBooking, id: data.id })),
      },
      custodyEvent: { create: jest.fn().mockResolvedValue({ id: 'event-id' }) },
      notification: { create: jest.fn(), createMany: jest.fn() },
      courierTask: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockImplementation(({ data }: { data: object }) => Promise.resolve(data)) },
      riderProfile: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      platformCatalogService: {
        findFirst: jest.fn().mockResolvedValue(service),
      },
      agentProfile: {
        findFirst: jest.fn().mockResolvedValue({
          id: bookingDto.agentId,
          userId: 'agent-user-id',
          services: [{
            code: service.code,
            name: 'Degree Attestation',
            price: 180,
            estimatedDays: 7,
          }],
        }),
      },
      platformPricingRule: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    const catalogue = { quote: jest.fn().mockResolvedValue(quote) } as unknown as AttestationCatalogService;
    const controller = new AttestationController(catalogue, prisma as unknown as PrismaService);

    const result = await controller.createBooking(
      { user: { id: 'customer-id' } },
      bookingDto,
    );

    expect(catalogue.quote).toHaveBeenCalledWith('degree', 5, 5, false, 180);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.attestationJob.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        customerId: 'customer-id',
        agentId: bookingDto.agentId,
        quotedTotal: quote.total,
        status: 'PICKUP_SCHEDULED',
      }),
      include: { agent: { select: { businessName: true } } },
    }));
    expect(transaction.custodyEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        jobId: transaction.attestationJob.create.mock.calls[0][0].data.id,
        eventType: 'BOOKED',
        actorId: 'customer-id',
      }),
    }));
    // A rider leg is opened to collect the originals from the customer for the agent.
    expect(transaction.courierTask.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      kind: 'ATTESTATION_PICKUP', status: 'OPEN', attestationJobId: transaction.attestationJob.create.mock.calls[0][0].data.id,
      codeHash: expect.any(String), codeEncrypted: expect.any(String),
    }) });
    expect(result.data).toMatchObject({
      ...createdBooking,
      id: transaction.attestationJob.create.mock.calls[0][0].data.id,
    });
  });

  it('rejects booking if the selected agent is no longer eligible', async () => {
    const prisma = {
      platformCatalogService: {
        findFirst: jest.fn().mockResolvedValue(service),
      },
      agentProfile: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const catalogue = { quote: jest.fn() } as unknown as AttestationCatalogService;
    const controller = new AttestationController(catalogue, prisma as unknown as PrismaService);

    await expect(controller.createBooking(
      { user: { id: 'customer-id' } },
      bookingDto,
    )).rejects.toBeInstanceOf(BadRequestException);
    expect(catalogue.quote).not.toHaveBeenCalled();
  });

  it('quotes the selected agent service price', async () => {
    const prisma = {
      platformCatalogService: {
        findFirst: jest.fn().mockResolvedValue({ code: bookingDto.serviceId }),
      },
      agentProfile: {
        findFirst: jest.fn().mockResolvedValue({ services: [{ price: 2400 }] }),
      },
    };
    const catalogue = { quote: jest.fn().mockResolvedValue(quote) } as unknown as AttestationCatalogService;
    const controller = new AttestationController(catalogue, prisma as unknown as PrismaService);

    await controller.createQuote({
      serviceId: bookingDto.serviceId,
      agentId: bookingDto.agentId,
      pickupDistanceKm: 5,
      returnDistanceKm: 5,
      express: false,
    });

    expect(catalogue.quote).toHaveBeenCalledWith('degree', 5, 5, false, 2400);
  });

  it('returns agent-specific prices with available services', async () => {
    const prisma = {
      platformCatalogService: {
        findFirst: jest.fn().mockResolvedValue({ code: bookingDto.serviceId }),
      },
      agentProfile: {
        findMany: jest.fn().mockResolvedValue([{
          id: bookingDto.agentId,
          businessName: 'ClearPath',
          address: 'Colombo',
          services: [{ estimatedDays: 8, price: 2400 }],
        }]),
      },
    };
    const controller = new AttestationController(
      { quote: jest.fn() } as unknown as AttestationCatalogService,
      prisma as unknown as PrismaService,
    );

    const result = await controller.listAvailableAgents({ serviceId: bookingDto.serviceId });

    expect(result.data).toEqual([{
      id: bookingDto.agentId,
      businessName: 'ClearPath',
      address: 'Colombo',
      latitude: null,
      longitude: null,
      estimatedDays: 8,
      serviceFee: 2400,
    }]);
  });

  it('calculates pickup and return distances from positions when the agent has a location', () => {
    const { attestationDistances } = jest.requireActual('../src/attestation/attestation.controller');
    const agent = { latitude: 6.9271, longitude: 79.8612 };
    // ~2.2 km north of the agent; the typed 1 km is ignored.
    const result = attestationDistances(agent, { pickupDistanceKm: 1, pickupLatitude: 6.9471, pickupLongitude: 79.8612 });
    expect(result.pickupKm).toBeCloseTo(2.9, 0);
    expect(result.returnKm).toBe(result.pickupKm);
    expect(attestationDistances({ latitude: null, longitude: null }, { pickupDistanceKm: 4, returnDistanceKm: 6 })).toEqual({ pickupKm: 4, returnKm: 6 });
    expect(() => attestationDistances(agent, {})).toThrow('Share the pickup location');
    expect(() => attestationDistances(agent, { pickupLatitude: 9.66, pickupLongitude: 80.02 })).toThrow('beyond the 200 km service area');
  });
});
