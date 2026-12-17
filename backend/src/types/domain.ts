import type { Assignment, ExclusionInput, FeasibilityReport, RepairResult } from './index';

export const WISHLIST_CATEGORIES = [
  'Books',
  'Technology',
  'Snacks',
  'Skincare',
  'Stationery',
  'Clothing',
  'Gaming',
  'Home Decor',
  'Handmade Gifts',
] as const;
export type WishlistCategory = (typeof WISHLIST_CATEGORIES)[number];

/** Limits chosen so every write fits one DynamoDB transaction (max 100 items). */
export const MAX_PARTICIPANTS = 50;
export const MAX_WITHDRAWALS_PER_CALL = 10;

export type RoomStatus = 'DRAFT' | 'READY' | 'LOCKED' | 'REPAIRED' | 'COMPLETED';

export interface Wishlist {
  categories: WishlistCategory[];
  /** Free-text "custom preferences". */
  custom: string[];
  note: string;
}

export interface Participant {
  id: string;
  name: string;
  email?: string;
  avatar: string;
  tags: string[];
  wishlist: Wishlist;
  status: 'active' | 'withdrawn';
  createdAt: string;
}

export interface Room {
  id: string;
  title: string;
  description: string;
  /** ISO date (YYYY-MM-DD). */
  exchangeDate: string;
  budgetCap: number;
  currency: string;
  status: RoomStatus;
  createdAt: string;
  lockedAt?: string;
  repairCount: number;
  /** Incremented on every write; used for conditional (optimistic-concurrency) writes. */
  version: number;
}

export interface ExclusionRuleRecord extends ExclusionInput {
  id: string;
}

export type AuditType =
  | 'ROOM_CREATED'
  | 'DRAW_GENERATED'
  | 'LOCKED'
  | 'WITHDRAWAL'
  | 'REPAIR'
  | 'REPAIR_FAILED'
  | 'REDRAW'
  | 'TOKEN_REISSUED'
  | 'COMPLETED';

export interface AuditEvent {
  id: string;
  at: string;
  type: AuditType;
  /** Never contains giver->receiver mappings. */
  message: string;
}

export interface RoomStats {
  participants: number;
  active: number;
  withdrawn: number;
  exclusionRules: number;
  repairedRelationships: number;
  repairCount: number;
  validation: 'unchecked' | 'feasible' | 'infeasible';
  hasDraft: boolean;
  revealLinksIssued: number;
}

/** Organiser-only view. */
export interface RoomSnapshot {
  room: Room;
  participants: Participant[];
  exclusions: ExclusionRuleRecord[];
  /** The draft or locked assignment, or null before the first successful draw. */
  assignment: Assignment | null;
  audit: AuditEvent[];
  stats: RoomStats;
}

/** What a participant may see. Contains nothing about anyone else's assignment. */
export interface RevealView {
  roomTitle: string;
  exchangeDate: string;
  budgetCap: number;
  currency: string;
  status: RoomStatus;
  me: { name: string; avatar: string; wishlist: Wishlist };
  recipient: { name: string; avatar: string; wishlist: Wishlist };
}

export interface ParticipantInput {
  name: string;
  email?: string;
  avatar?: string;
  tags?: string[];
  wishlist?: Partial<Wishlist>;
}

export interface RoomInput {
  title: string;
  description?: string;
  exchangeDate: string;
  budgetCap: number;
  currency?: string;
}

export interface RevealLink {
  participantId: string;
  token: string;
}

export interface DropoutOutcome {
  snapshot: RoomSnapshot;
  repair: RepairResult;
  persisted: boolean;
  /** Set when the organiser accepted a full redraw. */
  redrawn: boolean;
}

export type ServiceErrorCode =
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'VALIDATION'
  | 'CONFLICT'
  | 'BAD_STATE'
  | 'INFEASIBLE'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export class ServiceError extends Error {
  constructor(
    readonly code: ServiceErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

export interface ValidateOutcome {
  report: FeasibilityReport;
  activeParticipants: number;
}

/**
 * The single contract implemented by the local mock service now and by the
 * API Gateway client against the Lambda backend later.
 */
export interface SantaService {
  readonly mode: 'local' | 'aws';
  createRoom(input: RoomInput): Promise<{ roomId: string; organiserKey: string }>;
  getRoom(roomId: string, organiserKey: string): Promise<RoomSnapshot>;
  updateRoom(roomId: string, organiserKey: string, patch: Partial<RoomInput>): Promise<RoomSnapshot>;
  addParticipant(roomId: string, organiserKey: string, input: ParticipantInput): Promise<RoomSnapshot>;
  updateParticipant(
    roomId: string,
    organiserKey: string,
    participantId: string,
    patch: Partial<ParticipantInput>,
  ): Promise<RoomSnapshot>;
  removeParticipant(roomId: string, organiserKey: string, participantId: string): Promise<RoomSnapshot>;
  addExclusion(roomId: string, organiserKey: string, rule: ExclusionInput): Promise<RoomSnapshot>;
  removeExclusion(roomId: string, organiserKey: string, ruleId: string): Promise<RoomSnapshot>;
  validate(roomId: string, organiserKey: string): Promise<ValidateOutcome>;
  draw(roomId: string, organiserKey: string, opts: { expectedVersion: number; seed?: string }): Promise<RoomSnapshot>;
  lock(
    roomId: string,
    organiserKey: string,
    opts: { expectedVersion: number },
  ): Promise<{ snapshot: RoomSnapshot; links: RevealLink[] }>;
  reissueToken(roomId: string, organiserKey: string, participantId: string): Promise<RevealLink>;
  dropout(
    roomId: string,
    organiserKey: string,
    opts: { participantIds: string[]; expectedVersion: number; allowFullRedraw?: boolean },
  ): Promise<DropoutOutcome>;
  complete(roomId: string, organiserKey: string): Promise<RoomSnapshot>;
  getReveal(token: string): Promise<RevealView>;
  updateOwnWishlist(token: string, wishlist: Partial<Wishlist>): Promise<RevealView>;
}
