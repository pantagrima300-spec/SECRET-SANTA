import {
  ConstraintGraph,
  EngineInputError,
  checkFeasibility,
  drawAssignments,
  expandExclusions,
  repairDropout,
  validateAssignment,
} from '../algorithms';
import type { Assignment, ExclusionInput } from '../types';
import {
  MAX_PARTICIPANTS,
  MAX_WITHDRAWALS_PER_CALL,
  ServiceError,
  type AuditType,
  type DropoutOutcome,
  type Participant,
  type ParticipantInput,
  type RevealLink,
  type RevealView,
  type RoomInput,
  type RoomSnapshot,
  type SantaService,
  type ValidateOutcome,
  type Wishlist,
} from '../types/domain';
import { validateParticipantInput, validateRoomInput, validateWishlist } from '../validation/input';
import { constantTimeEqual, randomToken, sha256Hex, shortId } from './crypto';
import type { RoomRecord, RoomRepository, TokenEntry } from './repository';

const LOCKED_STATES = ['LOCKED', 'REPAIRED', 'COMPLETED'];
const AVATARS = ['🎅', '🦌', '⛄', '🎄', '🧝', '🍪', '🎁', '❄️', '🔔', '🧦', '🕯️', '🦉'];
const MAX_RETRIES = 5;

interface Tx {
  tokenPuts: TokenEntry[];
  tokenDeletes: string[];
}

/**
 * All business rules, independent of storage. The browser demo plugs in a localStorage
 * repository, Lambda plugs in DynamoDB. Every write is: load -> mutate a copy -> one
 * conditional, all-or-nothing commit keyed on the room version.
 */
export class SantaCore implements SantaService {
  constructor(
    protected readonly repo: RoomRepository,
    protected readonly now: () => Date = () => new Date(),
    readonly mode: 'local' | 'aws' = 'aws',
  ) {}

  // ---------- plumbing ----------

  private async authorized(roomId: string, key: string): Promise<RoomRecord> {
    const rec = typeof roomId === 'string' && roomId.length <= 64 ? await this.repo.load(roomId) : null;
    // Same error for unknown room and wrong key: do not reveal which rooms exist.
    const hash = await sha256Hex(typeof key === 'string' ? key : '');
    if (!rec || !constantTimeEqual(rec.organiserKeyHash, hash)) {
      throw new ServiceError('UNAUTHORIZED', 'Room not found or organiser key is invalid.');
    }
    return rec;
  }

  /**
   * Organiser mutation. `expectedVersion` makes the write conditional for the caller's view;
   * without it we retry on benign races (another request committed between our load and commit).
   */
  private async mutate<T>(
    roomId: string,
    key: string,
    expectedVersion: number | undefined,
    fn: (rec: RoomRecord, tx: Tx) => Promise<T> | T,
  ): Promise<T> {
    return this.mutateWith(() => this.authorized(roomId, key), expectedVersion, fn);
  }

  private async mutateWith<T>(
    load: () => Promise<RoomRecord>,
    expectedVersion: number | undefined,
    fn: (rec: RoomRecord, tx: Tx) => Promise<T> | T,
    bump = true,
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const before = await load();
      if (expectedVersion !== undefined && before.room.version !== expectedVersion) {
        throw new ServiceError('CONFLICT', 'This room changed since you loaded it (another tab or request). Reload and try again.');
      }
      const after: RoomRecord = structuredClone(before);
      // Bump first so returned snapshots carry the new version. Non-bumping writes (a participant's own
      // wishlist) are still guarded by the current version but must not invalidate the organiser's view.
      after.room.version = before.room.version + (bump ? 1 : 0);
      const tx: Tx = { tokenPuts: [], tokenDeletes: [] };
      const out = await fn(after, tx);
      try {
        await this.repo.commit({ before, after, ...tx });
        return out;
      } catch (e) {
        const retry = e instanceof ServiceError && e.code === 'CONFLICT' && expectedVersion === undefined && attempt < MAX_RETRIES;
        if (!retry) throw e;
      }
    }
  }

  private audit(rec: RoomRecord, type: AuditType, message: string): void {
    rec.audit.push({ id: shortId('ev'), at: this.now().toISOString(), type, message });
  }
  private activeIds(rec: RoomRecord): string[] {
    return rec.participants.filter((p) => p.status === 'active').map((p) => p.id);
  }
  private rules(rec: RoomRecord) {
    return expandExclusions(rec.exclusions);
  }

  private snapshot(rec: RoomRecord): RoomSnapshot {
    const active = this.activeIds(rec);
    const report = checkFeasibility(new ConstraintGraph(active, this.rules(rec)));
    return {
      room: { ...rec.room },
      participants: rec.participants.map((p) => ({ ...p })),
      exclusions: rec.exclusions.map((e) => ({ ...e })),
      assignment: rec.assignment ? { ...rec.assignment } : null,
      audit: rec.audit.map((a) => ({ ...a })),
      stats: {
        participants: rec.participants.length,
        active: active.length,
        withdrawn: rec.participants.length - active.length,
        exclusionRules: rec.exclusions.length,
        repairedRelationships: rec.repairedEdges,
        repairCount: rec.room.repairCount,
        validation: active.length === 0 ? 'unchecked' : report.feasible ? 'feasible' : 'infeasible',
        hasDraft: rec.assignment !== null,
        revealLinksIssued: Object.keys(rec.tokenHashes).length,
      },
    };
  }

  private requirePreLock(rec: RoomRecord, what: string): void {
    if (LOCKED_STATES.includes(rec.room.status)) {
      throw new ServiceError('BAD_STATE', `Assignments are locked, so you cannot ${what}. Use dropout repair for withdrawals.`);
    }
  }
  private invalidateDraft(rec: RoomRecord): void {
    rec.assignment = null;
    rec.room.status = 'DRAFT';
  }

  private async issueToken(rec: RoomRecord, tx: Tx, participantId: string): Promise<RevealLink> {
    this.revokeToken(rec, tx, participantId);
    const token = randomToken(32); // 256 bits
    const hash = await sha256Hex(token);
    rec.tokenHashes[participantId] = hash;
    tx.tokenPuts.push({ hash, roomId: rec.room.id, participantId });
    return { participantId, token };
  }
  private revokeToken(rec: RoomRecord, tx: Tx, participantId: string): void {
    const old = rec.tokenHashes[participantId];
    if (old) {
      tx.tokenDeletes.push(old);
      delete rec.tokenHashes[participantId];
    }
  }

  // ---------- rooms ----------

  async createRoom(input: RoomInput) {
    const v = validateRoomInput(input);
    const organiserKey = randomToken(24);
    const roomId = `r${randomToken(9).replace(/[-_]/g, 'x')}`;
    const rec: RoomRecord = {
      room: {
        id: roomId,
        title: v.title,
        description: v.description,
        exchangeDate: v.exchangeDate,
        budgetCap: v.budgetCap,
        currency: v.currency,
        status: 'DRAFT',
        createdAt: this.now().toISOString(),
        repairCount: 0,
        version: 1,
      },
      participants: [],
      exclusions: [],
      assignment: null,
      audit: [],
      organiserKeyHash: await sha256Hex(organiserKey),
      repairedEdges: 0,
      tokenHashes: {},
    };
    this.audit(rec, 'ROOM_CREATED', `Room "${v.title}" created.`);
    await this.repo.commit({ before: null, after: rec, tokenPuts: [], tokenDeletes: [] });
    return { roomId, organiserKey };
  }

  async getRoom(roomId: string, key: string): Promise<RoomSnapshot> {
    return this.snapshot(await this.authorized(roomId, key));
  }

  updateRoom(roomId: string, key: string, patch: Partial<RoomInput>): Promise<RoomSnapshot> {
    return this.mutate(roomId, key, undefined, (rec) => {
      const v = validateRoomInput({
        title: patch.title ?? rec.room.title,
        description: patch.description ?? rec.room.description,
        exchangeDate: patch.exchangeDate ?? rec.room.exchangeDate,
        budgetCap: patch.budgetCap ?? rec.room.budgetCap,
        currency: patch.currency ?? rec.room.currency,
      });
      Object.assign(rec.room, v);
      return this.snapshot(rec);
    });
  }

  // ---------- participants ----------

  addParticipant(roomId: string, key: string, input: ParticipantInput): Promise<RoomSnapshot> {
    return this.mutate(roomId, key, undefined, (rec) => {
      this.requirePreLock(rec, 'add participants');
      const v = validateParticipantInput(input);
      if (rec.participants.length >= MAX_PARTICIPANTS) {
        throw new ServiceError('VALIDATION', `A room can have at most ${MAX_PARTICIPANTS} participants.`);
      }
      this.assertUniqueName(rec, v.name);
      rec.participants.push({
        id: shortId('u'),
        name: v.name,
        ...(v.email ? { email: v.email } : {}),
        avatar: v.avatar || AVATARS[rec.participants.length % AVATARS.length]!,
        tags: v.tags,
        wishlist: v.wishlist,
        status: 'active',
        createdAt: this.now().toISOString(),
      });
      this.invalidateDraft(rec);
      return this.snapshot(rec);
    });
  }

  private assertUniqueName(rec: RoomRecord, name: string, exceptId?: string): void {
    const clash = rec.participants.some(
      (p) => p.id !== exceptId && p.status === 'active' && p.name.toLowerCase() === name.toLowerCase(),
    );
    if (clash) throw new ServiceError('VALIDATION', `There is already a participant named "${name}".`);
  }

  updateParticipant(roomId: string, key: string, pid: string, patch: Partial<ParticipantInput>): Promise<RoomSnapshot> {
    return this.mutate(roomId, key, undefined, (rec) => {
      const p = rec.participants.find((x) => x.id === pid);
      if (!p) throw new ServiceError('NOT_FOUND', 'Participant not found.');
      const merged = validateParticipantInput({
        name: patch.name ?? p.name,
        email: patch.email === undefined ? p.email : patch.email,
        avatar: patch.avatar ?? p.avatar,
        tags: patch.tags ?? p.tags,
        wishlist: patch.wishlist ? { ...p.wishlist, ...patch.wishlist } : p.wishlist,
      });
      if (p.status === 'active') this.assertUniqueName(rec, merged.name, pid);
      p.name = merged.name;
      if (merged.email) p.email = merged.email;
      else delete p.email;
      p.avatar = merged.avatar || p.avatar;
      p.tags = merged.tags;
      p.wishlist = merged.wishlist;
      return this.snapshot(rec);
    });
  }

  removeParticipant(roomId: string, key: string, pid: string): Promise<RoomSnapshot> {
    return this.mutate(roomId, key, undefined, (rec) => {
      this.requirePreLock(rec, 'remove participants directly');
      if (!rec.participants.some((p) => p.id === pid)) throw new ServiceError('NOT_FOUND', 'Participant not found.');
      rec.participants = rec.participants.filter((p) => p.id !== pid);
      rec.exclusions = rec.exclusions.filter((e) => e.a !== pid && e.b !== pid);
      this.invalidateDraft(rec);
      return this.snapshot(rec);
    });
  }

  // ---------- exclusions ----------

  addExclusion(roomId: string, key: string, rule: ExclusionInput): Promise<RoomSnapshot> {
    return this.mutate(roomId, key, undefined, (rec) => {
      this.requirePreLock(rec, 'add exclusion rules');
      const ok = (id: unknown) => typeof id === 'string' && rec.participants.some((p) => p.id === id && p.status === 'active');
      if (!ok(rule?.a) || !ok(rule?.b)) throw new ServiceError('VALIDATION', 'Both participants must exist in this room.');
      if (rule.a === rule.b) throw new ServiceError('VALIDATION', 'A participant is already never matched with themselves.');
      const dup = rec.exclusions.some(
        (e) =>
          (e.a === rule.a && e.b === rule.b && (e.bidirectional || !rule.bidirectional)) ||
          (e.a === rule.b && e.b === rule.a && e.bidirectional),
      );
      if (dup) throw new ServiceError('VALIDATION', 'That exclusion already exists.');
      if (rec.exclusions.some((e) => e.a === rule.a && e.b === rule.b)) {
        // one-way a->b exists; widening to both ways replaces it (storage key is a#b)
        rec.exclusions = rec.exclusions.filter((e) => !(e.a === rule.a && e.b === rule.b));
      }
      rec.exclusions.push({ id: shortId('x'), a: rule.a, b: rule.b, bidirectional: !!rule.bidirectional });
      this.invalidateDraft(rec);
      return this.snapshot(rec);
    });
  }

  removeExclusion(roomId: string, key: string, ruleId: string): Promise<RoomSnapshot> {
    return this.mutate(roomId, key, undefined, (rec) => {
      this.requirePreLock(rec, 'change exclusion rules');
      if (!rec.exclusions.some((e) => e.id === ruleId)) throw new ServiceError('NOT_FOUND', 'Rule not found.');
      rec.exclusions = rec.exclusions.filter((e) => e.id !== ruleId);
      this.invalidateDraft(rec);
      return this.snapshot(rec);
    });
  }

  // ---------- matching ----------

  async validate(roomId: string, key: string): Promise<ValidateOutcome> {
    const rec = await this.authorized(roomId, key);
    const active = this.activeIds(rec);
    return { report: checkFeasibility(new ConstraintGraph(active, this.rules(rec))), activeParticipants: active.length };
  }

  draw(roomId: string, key: string, opts: { expectedVersion: number; seed?: string }): Promise<RoomSnapshot> {
    return this.mutate(roomId, key, opts.expectedVersion, (rec) => {
      this.requirePreLock(rec, 'redraw');
      const result = drawAssignments(this.activeIds(rec), this.rules(rec), opts.seed ? { seed: opts.seed } : {});
      if (!result.ok) throw new ServiceError('INFEASIBLE', result.error.message, result.error.report);
      rec.assignment = result.assignment;
      rec.room.status = 'READY';
      this.audit(rec, 'DRAW_GENERATED', `Draw generated for ${this.activeIds(rec).length} participants (${result.stats.strategy}).`);
      return this.snapshot(rec);
    });
  }

  lock(roomId: string, key: string, opts: { expectedVersion: number }) {
    return this.mutate(roomId, key, opts.expectedVersion, async (rec, tx) => {
      if (rec.room.status !== 'READY' || !rec.assignment) {
        throw new ServiceError('BAD_STATE', 'Run a successful draw before locking assignments.');
      }
      const check = validateAssignment(this.activeIds(rec), this.rules(rec), rec.assignment);
      if (!check.valid) throw new ServiceError('INTERNAL', 'The draft assignment failed validation; redraw before locking.');
      const links: RevealLink[] = [];
      for (const pid of this.activeIds(rec)) links.push(await this.issueToken(rec, tx, pid));
      rec.room.status = 'LOCKED';
      rec.room.lockedAt = this.now().toISOString();
      this.audit(rec, 'LOCKED', `Assignments locked; ${links.length} private reveal links issued.`);
      return { snapshot: this.snapshot(rec), links };
    });
  }

  reissueToken(roomId: string, key: string, pid: string): Promise<RevealLink> {
    return this.mutate(roomId, key, undefined, async (rec, tx) => {
      if (!LOCKED_STATES.includes(rec.room.status)) {
        throw new ServiceError('BAD_STATE', 'Reveal links exist only after assignments are locked.');
      }
      const p = rec.participants.find((x) => x.id === pid && x.status === 'active');
      if (!p) throw new ServiceError('NOT_FOUND', 'Participant not found.');
      const link = await this.issueToken(rec, tx, pid);
      this.audit(rec, 'TOKEN_REISSUED', `Reveal link reissued for ${p.name}; the previous link no longer works.`);
      return link;
    });
  }

  dropout(
    roomId: string,
    key: string,
    opts: { participantIds: string[]; expectedVersion: number; allowFullRedraw?: boolean },
  ): Promise<DropoutOutcome> {
    return this.mutate(roomId, key, opts.expectedVersion, (rec, tx) => {
      if (!['LOCKED', 'REPAIRED'].includes(rec.room.status) || !rec.assignment) {
        throw new ServiceError('BAD_STATE', 'Dropout repair applies only after assignments are locked.');
      }
      if (!Array.isArray(opts.participantIds) || opts.participantIds.length === 0) {
        throw new ServiceError('VALIDATION', 'Choose at least one participant to withdraw.');
      }
      const ids = [...new Set(opts.participantIds)];
      if (ids.length > MAX_WITHDRAWALS_PER_CALL) {
        throw new ServiceError('VALIDATION', `At most ${MAX_WITHDRAWALS_PER_CALL} withdrawals per request.`);
      }
      const names = ids.map((id) => {
        const p = rec.participants.find((x) => x.id === id && x.status === 'active');
        if (!p) throw new ServiceError('NOT_FOUND', 'Participant not found or already withdrawn.');
        return p.name;
      });

      let repair;
      try {
        repair = repairDropout(rec.assignment, ids, this.rules(rec));
      } catch (e) {
        if (e instanceof EngineInputError) throw new ServiceError('VALIDATION', e.message);
        throw e;
      }

      const commit = (next: Assignment, redrawn: boolean, changed: number): DropoutOutcome => {
        for (const id of ids) {
          rec.participants.find((x) => x.id === id)!.status = 'withdrawn';
          this.revokeToken(rec, tx, id);
        }
        rec.assignment = next;
        rec.room.status = 'REPAIRED';
        rec.room.repairCount += 1;
        rec.repairedEdges += changed;
        this.audit(rec, 'WITHDRAWAL', `${names.join(', ')} withdrew.`);
        this.audit(
          rec,
          redrawn ? 'REDRAW' : 'REPAIR',
          redrawn
            ? `Full redraw of ${Object.keys(next).length} remaining participants accepted by the organiser.`
            : `${changed} assignment${changed === 1 ? '' : 's'} changed; ${Object.keys(next).length - changed} preserved.`,
        );
        return { snapshot: this.snapshot(rec), repair, persisted: true, redrawn };
      };

      if (repair.status === 'repaired') return commit(repair.assignment, false, repair.changedCount);

      this.audit(rec, 'REPAIR_FAILED', `Repair after withdrawal of ${names.join(', ')} not applied: ${repair.status.replace(/_/g, ' ')}.`);

      if (repair.status === 'broader_reassignment_required' && opts.allowFullRedraw) {
        const remaining = this.activeIds(rec).filter((id) => !ids.includes(id));
        const redraw = drawAssignments(remaining, this.rules(rec));
        if (redraw.ok) return commit(redraw.assignment, true, remaining.length);
      }
      return { snapshot: this.snapshot(rec), repair, persisted: false, redrawn: false };
    });
  }

  complete(roomId: string, key: string): Promise<RoomSnapshot> {
    return this.mutate(roomId, key, undefined, (rec) => {
      if (!['LOCKED', 'REPAIRED'].includes(rec.room.status)) throw new ServiceError('BAD_STATE', 'Only locked exchanges can be completed.');
      rec.room.status = 'COMPLETED';
      this.audit(rec, 'COMPLETED', 'Exchange marked completed.');
      return this.snapshot(rec);
    });
  }

  // ---------- participant-facing ----------

  private async resolveToken(token: string): Promise<{ rec: RoomRecord; me: Participant; hash: string }> {
    const notFound = new ServiceError('NOT_FOUND', 'This reveal link is not valid. It may have been replaced or revoked.');
    if (typeof token !== 'string' || token.length < 20 || token.length > 128) throw notFound;
    const hash = await sha256Hex(token);
    const entry = await this.repo.findToken(hash);
    if (!entry) throw notFound;
    const rec = await this.repo.load(entry.roomId);
    const me = rec?.participants.find((p) => p.id === entry.participantId && p.status === 'active');
    // The room record is the source of truth: a token not listed there has been revoked.
    if (!rec || !me || rec.tokenHashes[me.id] !== hash) throw notFound;
    return { rec, me, hash };
  }

  private reveal(rec: RoomRecord, me: Participant): RevealView {
    if (!LOCKED_STATES.includes(rec.room.status) || !rec.assignment) {
      throw new ServiceError('BAD_STATE', 'The organiser has not locked the draw yet. Check back soon!');
    }
    const recipient = rec.participants.find((p) => p.id === rec.assignment![me.id]);
    if (!recipient) throw new ServiceError('INTERNAL', 'Assignment unavailable.');
    return {
      roomTitle: rec.room.title,
      exchangeDate: rec.room.exchangeDate,
      budgetCap: rec.room.budgetCap,
      currency: rec.room.currency,
      status: rec.room.status,
      me: { name: me.name, avatar: me.avatar, wishlist: me.wishlist },
      recipient: { name: recipient.name, avatar: recipient.avatar, wishlist: recipient.wishlist },
    };
  }

  async getReveal(token: string): Promise<RevealView> {
    const { rec, me } = await this.resolveToken(token);
    return this.reveal(rec, me);
  }

  async updateOwnWishlist(token: string, wishlist: Partial<Wishlist>): Promise<RevealView> {
    const first = await this.resolveToken(token);
    const pid = first.me.id;
    const roomId = first.rec.room.id;
    return this.mutateWith(
      async () => (await this.resolveToken(token)).rec,
      undefined,
      (rec) => {
        const me = rec.participants.find((p) => p.id === pid && p.status === 'active');
        if (!me || rec.room.id !== roomId) throw new ServiceError('NOT_FOUND', 'This reveal link is not valid.');
        me.wishlist = validateWishlist({ ...me.wishlist, ...wishlist });
        return this.reveal(rec, me);
      },
      false,
    );
  }
}
