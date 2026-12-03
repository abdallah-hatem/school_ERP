import type { Request } from 'express';
import type { ServiceCaller } from '../../../common/decorators/service-key.decorator';
import type { ServiceKeys } from '../../../config';

/** The keys each caller may use (`AppConfig.serviceKeys`); null: that caller has none here. A token, so e2e can rotate. */
export const SERVICE_KEYS = Symbol('SERVICE_KEYS');
export type ServiceKeysByCaller = Record<ServiceCaller, ServiceKeys | null>;

/**
 * The TCP socket's peer address — never `req.ip`, which follows `X-Forwarded-For` when
 * `TRUST_PROXY` allows. A token, so e2e can stand in a public address (supertest is loopback).
 */
export const SERVICE_KEY_PEER = Symbol('SERVICE_KEY_PEER');
export type PeerOf = (req: Request) => string | undefined;

export const socketPeer: PeerOf = (req) => req.socket?.remoteAddress;
