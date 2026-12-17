import type { Assignment } from '../types';
import type { AuditEvent, ExclusionRuleRecord, Participant, Room } from '../types/domain';

/** Everything stored for one room. Internal: never returned to clients as-is. */
export interface RoomRecord {
  room: Room;
  participants: Participant[];
  exclusions: ExclusionRuleRecord[];
  assignment: Assignment | null;
  audit: AuditEvent[];
  organiserKeyHash: string;
  repairedEdges: number;
  /** participantId -> sha256(token). Raw tokens are never stored. */
  tokenHashes: Record<string, string>;
}

export interface TokenEntry {
  hash: string;
  roomId: string;
  participantId: string;
}

export interface Commit {
  /** null when creating a room. */
  before: RoomRecord | null;
  after: RoomRecord;
  tokenPuts: TokenEntry[];
  tokenDeletes: string[];
}

/**
 * Persistence port. Implementations must make `commit` all-or-nothing and must throw
 * ServiceError('CONFLICT') if the stored room version is not `before.room.version`
 * (or, for creation, if the room already exists).
 */
export interface RoomRepository {
  load(roomId: string): Promise<RoomRecord | null>;
  commit(change: Commit): Promise<void>;
  findToken(hash: string): Promise<{ roomId: string; participantId: string } | null>;
}
