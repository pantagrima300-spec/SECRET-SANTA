'use client';

import Link from 'next/link';
import { use, useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CalendarDays, CheckCheck, ClipboardCopy, Eye, EyeOff, KeyRound, Link2, Lock, Pencil, Plus, RefreshCw, ShieldCheck,
  Sparkles, Trash2, UserMinus, Users, Wallet, Dices, Layers, Clock3,
} from 'lucide-react';
import { Shell } from '@/components/Chrome';
import { Modal } from '@/components/Modal';
import { ParticipantDialog } from '@/components/ParticipantForm';
import { ExclusionPanel } from '@/components/ExclusionPanel';
import { DropoutLab } from '@/components/DropoutLab';
import { useToast } from '@/components/Providers';
import { getService } from '@/lib/service';
import { dropLink, getLinkVault, getOrganiserKey, revealUrl, saveLinks, type LinkVault } from '@/lib/keys';
import { celebrate } from '@/lib/confetti';
import type { FeasibilityReport, RepairResult } from '@shared/types';
import { ServiceError, type Participant, type RoomSnapshot, type RoomStatus } from '@shared/types/domain';

const STATUSES: RoomStatus[] = ['DRAFT', 'READY', 'LOCKED', 'REPAIRED', 'COMPLETED'];
const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export default function Studio({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const svc = useMemo(() => getService(), []);
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [snap, setSnap] = useState<RoomSnapshot | null>(null);
  const [loadError, setLoadError] = useState('');
  const [vault, setVault] = useState<LinkVault>({});
  const [report, setReport] = useState<FeasibilityReport | null>(null);
  const [drawError, setDrawError] = useState<{ message: string; report?: FeasibilityReport } | null>(null);
  const [showAssign, setShowAssign] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const [editing, setEditing] = useState<Participant | null>(null);
  const [adding, setAdding] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [withdraw, setWithdraw] = useState<Participant | null>(null);
  const [lastRepair, setLastRepair] = useState<{ repair: RepairResult; ids: string[]; persisted: boolean; redrawn: boolean } | null>(null);

  useEffect(() => {
    const k = getOrganiserKey(id);
    setKey(k);
    setVault(getLinkVault(id));
    if (!k) return;
    svc.getRoom(id, k).then(setSnap, (e) => setLoadError(e instanceof Error ? e.message : 'Could not load room.'));
  }, [id, svc]);

  const fail = useCallback(
    async (e: unknown) => {
      const msg = e instanceof Error ? e.message : 'Something went wrong.';
      toast(msg, 'error');
      if (e instanceof ServiceError && e.code === 'CONFLICT' && key) setSnap(await svc.getRoom(id, key));
    },
    [toast, svc, id, key],
  );

  /** Runs a mutation that returns a fresh snapshot; refreshes state, reports errors. */
  const apply = useCallback(
    async (label: string, fn: (k: string) => Promise<RoomSnapshot>, ok?: string) => {
      if (!key) return;
      setBusy(label);
      try {
        const s = await fn(key);
        setSnap(s);
        setReport(null);
        setDrawError(null);
        if (ok) toast(ok, 'ok');
      } catch (e) {
        await fail(e);
        throw e;
      } finally {
        setBusy(null);
      }
    },
    [key, toast, fail],
  );

  if (key === undefined) return <Shell><p className="py-24 text-center text-muted">Loading…</p></Shell>;
  if (!key || loadError)
    return (
      <Shell>
        <div className="card mx-auto max-w-md p-8 text-center">
          <KeyRound className="mx-auto mb-3 text-gold" size={34} />
          <h1 className="text-2xl font-extrabold">Organiser access needed</h1>
          <p className="mt-2 text-muted">
            {loadError || 'This room is not saved as yours on this device. In local demo mode, organiser access lives in the browser that created the room.'}
          </p>
          <Link href="/" className="btn btn-primary mt-5">Back home</Link>
        </div>
      </Shell>
    );
  if (!snap) return <Shell><p className="py-24 text-center text-muted">Loading room…</p></Shell>;

  const { room, stats } = snap;
  const locked = ['LOCKED', 'REPAIRED', 'COMPLETED'].includes(room.status);
  const active = snap.participants.filter((p) => p.status === 'active');
  const withdrawn = snap.participants.filter((p) => p.status === 'withdrawn');
  const nameOf = (pid: string) => snap.participants.find((p) => p.id === pid)?.name ?? '?';

  async function validate() {
    setBusy('validate');
    try {
      const out = await svc.validate(id, key!);
      setReport(out.report);
      toast(out.report.feasible ? 'Constraints are satisfiable. A valid draw exists.' : 'These constraints cannot produce a valid draw.', out.report.feasible ? 'ok' : 'error');
    } catch (e) {
      await fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function draw() {
    try {
      await apply('draw', (k) => svc.draw(id, k, { expectedVersion: snap!.room.version }), 'Draw complete and independently validated. Lock it when you are happy.');
      celebrate('big');
    } catch (e) {
      if (e instanceof ServiceError && e.code === 'INFEASIBLE') setDrawError({ message: e.message, report: e.details as FeasibilityReport });
    }
  }

  async function lock() {
    setBusy('lock');
    try {
      const out = await svc.lock(id, key!, { expectedVersion: snap!.room.version });
      saveLinks(id, out.links);
      setVault(getLinkVault(id));
      setSnap(out.snapshot);
      toast(`Locked. ${out.links.length} private reveal links are ready to copy.`, 'ok');
      celebrate('small');
    } catch (e) {
      await fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function copy(text: string, ok: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(ok, 'ok');
    } catch {
      toast('Clipboard is blocked by the browser. Select and copy manually.', 'error');
    }
  }
  const copyAll = () => {
    const lines = active.filter((p) => vault[p.id]).map((p) => `${p.name}: ${revealUrl(vault[p.id]!)}`);
    if (lines.length === 0) return toast('No links stored on this device. Use Reissue on each participant.', 'error');
    copy(lines.join('\n'), `Copied ${lines.length} reveal links.`);
  };

  async function reissue(p: Participant) {
    try {
      const l = await svc.reissueToken(id, key!, p.id);
      saveLinks(id, [l]);
      setVault(getLinkVault(id));
      setSnap(await svc.getRoom(id, key!));
      await copy(revealUrl(l.token), `New link for ${p.name} copied. The old one no longer works.`);
    } catch (e) {
      await fail(e);
    }
  }

  async function doWithdraw(ids: string[], allowFullRedraw = false) {
    setBusy('dropout');
    try {
      const out = await svc.dropout(id, key!, { participantIds: ids, expectedVersion: snap!.room.version, allowFullRedraw });
      setSnap(out.snapshot);
      setLastRepair({ repair: out.repair, ids, persisted: out.persisted, redrawn: out.redrawn });
      for (const pid of ids) if (out.persisted) dropLink(id, pid);
      setVault(getLinkVault(id));
      if (out.persisted) celebrate('small');
      toast(out.persisted ? 'Withdrawal applied.' : 'Nothing was changed. See details below.', out.persisted ? 'ok' : 'info');
    } catch (e) {
      await fail(e);
    } finally {
      setBusy(null);
      setWithdraw(null);
    }
  }

  async function bulkAdd() {
    const names = bulkText.split('\n').map((s) => s.trim()).filter(Boolean);
    setBusy('bulk');
    let added = 0;
    try {
      for (const name of names) {
        const s = await svc.addParticipant(id, key!, { name });
        setSnap(s);
        added++;
      }
      toast(`Added ${added} participants.`, 'ok');
      setBulk(false);
      setBulkText('');
    } catch (e) {
      await fail(e);
      toast(`Added ${added} before the error.`, 'info');
    } finally {
      setBusy(null);
    }
  }

  const stepIdx = STATUSES.indexOf(room.status);

  return (
    <Shell>
      <div className="mx-auto max-w-6xl space-y-6 px-4">
        {/* Overview */}
        <section className="card p-5 sm:p-6" aria-labelledby="room-h">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 id="room-h" className="text-3xl font-extrabold sm:text-4xl">{room.title}</h1>
              {room.description && <p className="mt-1 max-w-xl text-muted">{room.description}</p>}
            </div>
            <div className="flex flex-wrap gap-2 text-sm font-bold">
              <span className="chip"><CalendarDays size={14} /> {fmtDate(room.exchangeDate)}</span>
              <span className="chip"><Wallet size={14} /> {room.currency}{room.budgetCap} cap</span>
              <span className="chip"><Users size={14} /> {stats.active} active</span>
            </div>
          </div>
          <ol className="mt-5 flex flex-wrap gap-2" aria-label="Room status">
            {STATUSES.map((s, i) => (
              <li key={s} aria-current={s === room.status ? 'step' : undefined} className={`chip ${s === room.status ? 'on' : ''}`} style={i > stepIdx ? { opacity: 0.7 } : undefined}>
                {s}
              </li>
            ))}
          </ol>
          <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {[
              ['Participants', `${stats.active}${stats.withdrawn ? ` (+${stats.withdrawn} out)` : ''}`],
              ['Exclusion rules', stats.exclusionRules],
              ['Validation', stats.validation === 'unchecked' ? 'Not checked' : stats.validation === 'feasible' ? 'Draw possible' : 'No valid draw'],
              ['Repairs', stats.repairCount],
              ['Relationships repaired', stats.repairedRelationships],
              ['Reveal links', stats.revealLinksIssued],
            ].map(([k, v]) => (
              <div key={String(k)} className="rounded-xl border border-[color-mix(in_srgb,var(--fg)_14%,transparent)] p-3">
                <dt className="text-xs uppercase tracking-wider text-muted">{k}</dt>
                <dd className="mt-0.5 text-lg font-extrabold">{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Participants */}
          <section className="card p-5" aria-labelledby="people-h">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="people-h" className="flex items-center gap-2 text-2xl font-extrabold"><Users className="text-mint" size={22} /> Participants</h2>
              {!locked && (
                <div className="flex gap-2">
                  <button className="btn btn-sm" onClick={() => setBulk(true)}><Layers size={14} /> Bulk add</button>
                  <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={14} /> Add</button>
                </div>
              )}
            </div>
            {snap.participants.length === 0 ? (
              <p className="py-10 text-center text-muted">No participants yet. Add the first one to get started.</p>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {snap.participants.map((p) => (
                  <motion.li key={p.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: p.status === 'withdrawn' ? 0.5 : 1, y: 0 }} className="rounded-xl border border-[color-mix(in_srgb,var(--fg)_16%,transparent)] p-3">
                    <div className="flex items-start gap-3">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--fg)_9%,transparent)] text-2xl">{p.avatar}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold">{p.name}</span>
                          <span className="chip" style={{ color: p.status === 'active' ? 'var(--mint-ink)' : 'var(--coral-ink)' }}>{p.status}</span>
                          {p.tags.map((t) => <span key={t} className="chip">#{t}</span>)}
                        </div>
                        <p className="mt-1 text-sm text-muted">
                          {p.wishlist.categories.length + p.wishlist.custom.length === 0
                            ? 'No wishlist yet'
                            : [...p.wishlist.categories, ...p.wishlist.custom].join(' · ')}
                        </p>
                        {p.wishlist.note && <p className="mt-0.5 text-sm italic">“{p.wishlist.note}”</p>}
                      </div>
                      <div className="flex shrink-0 gap-1.5">
                        <button className="btn btn-sm" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil size={14} /></button>
                        {p.status === 'active' && (
                          <button
                            className="btn btn-sm"
                            aria-label={locked ? `Withdraw ${p.name}` : `Remove ${p.name}`}
                            onClick={() => (locked ? setWithdraw(p) : apply('remove', (k) => svc.removeParticipant(id, k, p.id), `${p.name} removed.`).catch(() => {}))}
                          >
                            {locked ? <UserMinus size={14} /> : <Trash2 size={14} />}
                          </button>
                        )}
                      </div>
                    </div>
                  </motion.li>
                ))}
              </ul>
            )}
          </section>

          <ExclusionPanel
            snap={snap}
            locked={locked}
            showAssignments={showAssign}
            onAdd={(rule) => apply('rule', (k) => svc.addExclusion(id, k, rule), 'NO MATCH rule added.')}
            onRemove={(rid) => apply('rule', (k) => svc.removeExclusion(id, k, rid), 'Rule removed.').catch(() => {})}
          />
        </div>

        {/* Matching controls */}
        <section className="card p-5" aria-labelledby="match-h">
          <h2 id="match-h" className="flex items-center gap-2 text-2xl font-extrabold"><Dices className="text-gold" size={22} /> Matching controls</h2>
          <div className="mt-4 flex flex-wrap gap-2.5">
            <button className="btn" onClick={validate} disabled={busy !== null || stats.active === 0}><ShieldCheck size={16} /> Validate constraints</button>
            <button className="btn btn-primary" onClick={draw} disabled={busy !== null || locked || stats.active < 2}>
              <Sparkles size={16} /> {snap.assignment && !locked ? 'Redraw' : 'Run constraint draw'}
            </button>
            <button className="btn btn-mint" onClick={lock} disabled={busy !== null || room.status !== 'READY'}><Lock size={16} /> Lock assignments</button>
            <button className="btn" onClick={copyAll} disabled={!locked}><ClipboardCopy size={16} /> Copy reveal links</button>
            <button className="btn" onClick={() => setShowAssign((s) => !s)} disabled={!snap.assignment} aria-pressed={showAssign}>
              {showAssign ? <EyeOff size={16} /> : <Eye size={16} />} {showAssign ? 'Hide' : 'Show'} assignments
            </button>
            {room.status === 'LOCKED' || room.status === 'REPAIRED' ? (
              <button className="btn" onClick={() => apply('complete', (k) => svc.complete(id, k), 'Exchange marked completed.').catch(() => {})}><CheckCheck size={16} /> Mark completed</button>
            ) : null}
          </div>
          <p className="mt-2 text-xs text-muted">Drawing never weakens a rule: if the rules are contradictory you get an explanation instead of a result. Nothing is shared with participants until you lock.</p>

          {report && (
            <div className="mt-4 rounded-xl border p-4" style={{ borderColor: report.feasible ? 'var(--mint)' : 'var(--coral)' }} role="status">
              <p className={`font-bold ${report.feasible ? 'text-mint' : 'text-coral'}`}>{report.feasible ? 'Feasible' : 'Infeasible'}</p>
              {report.feasible ? <p className="text-sm">{report.summary}</p> : (
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                  {report.issues.map((i, n) => <li key={n}>{renderNames(i.message, snap.participants)}</li>)}
                </ul>
              )}
            </div>
          )}
          {drawError && (
            <div className="mt-4 rounded-xl border p-4" style={{ borderColor: 'var(--coral)' }} role="alert">
              <p className="font-bold text-coral">No valid draw could be generated. Nothing was changed.</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                {(drawError.report?.issues ?? []).map((i, n) => <li key={n}>{renderNames(i.message, snap.participants)}</li>)}
              </ul>
              <p className="mt-2 text-sm text-muted">Remove or relax a rule involving the people above, or add participants, then try again.</p>
            </div>
          )}
        </section>

        {/* Assignment status */}
        {active.length > 0 && (
          <section className="card p-5" aria-labelledby="status-h">
            <h2 id="status-h" className="flex items-center gap-2 text-2xl font-extrabold"><Link2 className="text-mint" size={22} /> Assignment status</h2>
            <p className="mt-1 text-sm text-muted">
              {!snap.assignment ? 'No draw yet.' : !locked ? 'Draft draw ready. Participants cannot see it until you lock.' : 'Locked. Share each person’s private link with them only.'}
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[32rem] text-left text-sm">
                <thead className="text-xs uppercase tracking-wider text-muted">
                  <tr><th className="py-2">Person</th><th>Draw</th><th>Link</th><th className="text-right">Actions</th></tr>
                </thead>
                <tbody>
                  {active.map((p) => (
                    <tr key={p.id} className="border-t border-[color-mix(in_srgb,var(--fg)_12%,transparent)]">
                      <td className="py-2 font-bold">{p.avatar} {p.name}</td>
                      <td>{!snap.assignment ? '—' : showAssign ? `→ ${nameOf(snap.assignment[p.id]!)}` : <span className="text-muted">hidden</span>}</td>
                      <td>{locked ? (vault[p.id] ? <span className="text-mint">issued</span> : <span className="text-gold">not on this device</span>) : '—'}</td>
                      <td className="space-x-1.5 py-1.5 text-right">
                        {locked && (
                          <>
                            <button className="btn btn-sm" disabled={!vault[p.id]} onClick={() => copy(revealUrl(vault[p.id]!), `Link for ${p.name} copied.`)}><ClipboardCopy size={13} /> Copy</button>
                            <button className="btn btn-sm" onClick={() => reissue(p)}><RefreshCw size={13} /> Reissue</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {withdrawn.length > 0 && <p className="mt-3 text-sm text-muted">Withdrawn: {withdrawn.map((p) => p.name).join(', ')}</p>}
          </section>
        )}

        {/* Repair outcome */}
        {lastRepair && (
          <section className="card p-5" aria-labelledby="repair-h" role="status">
            <h2 id="repair-h" className="flex items-center gap-2 text-2xl font-extrabold"><UserMinus className="text-coral" size={22} /> Withdrawal result</h2>
            {lastRepair.repair.status === 'repaired' ? (
              <>
                <p className="mt-2 font-bold text-mint">
                  Repaired with {lastRepair.repair.changedCount} changed assignment{lastRepair.repair.changedCount === 1 ? '' : 's'}; {lastRepair.repair.preservedCount} unchanged.
                </p>
                <ul className="mt-2 space-y-1 text-sm">
                  {lastRepair.repair.changes.map((c) => (
                    <li key={c.giver}><b>{nameOf(c.giver)}</b> now gives to <b>{nameOf(c.to)}</b> <span className="text-muted">(was {nameOf(c.from)})</span></li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted">Only affected participants’ reveal pages change. Everyone else keeps the same recipient.</p>
              </>
            ) : lastRepair.repair.status === 'broader_reassignment_required' ? (
              <>
                <p className="mt-2 font-bold text-gold">No minimal repair found. Nothing was changed.</p>
                <p className="mt-1 text-sm">{lastRepair.repair.message}</p>
                {!lastRepair.persisted && (
                  <button className="btn btn-coral mt-3" onClick={() => doWithdraw(lastRepair.ids, true)} disabled={busy !== null}>
                    Accept full redraw of the remaining participants
                  </button>
                )}
              </>
            ) : (
              <>
                <p className="mt-2 font-bold text-coral">Repair impossible. Nothing was changed.</p>
                <p className="mt-1 text-sm">{renderNames(lastRepair.repair.message, snap.participants)}</p>
              </>
            )}
          </section>
        )}

        <DropoutLab />

        {/* Audit */}
        <section className="card p-5" aria-labelledby="audit-h">
          <h2 id="audit-h" className="flex items-center gap-2 text-2xl font-extrabold"><Clock3 className="text-gold" size={22} /> Audit timeline</h2>
          <ol className="mt-4 space-y-3 border-l-2 border-[color-mix(in_srgb,var(--fg)_20%,transparent)] pl-4">
            {[...snap.audit].reverse().map((e) => (
              <li key={e.id} className="relative">
                <span className="absolute -left-[1.35rem] top-1.5 h-2.5 w-2.5 rounded-full bg-gold" />
                <p className="text-sm font-bold">{e.type.replace(/_/g, ' ')}</p>
                <p className="text-sm text-muted">{e.message}</p>
                <time className="text-xs text-muted" dateTime={e.at}>{new Date(e.at).toLocaleString()}</time>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <ParticipantDialog open={adding} onClose={() => setAdding(false)} onSubmit={(input) => apply('add', (k) => svc.addParticipant(id, k, input), 'Participant added.')} />
      <ParticipantDialog open={!!editing} initial={editing ?? undefined} onClose={() => setEditing(null)} onSubmit={(input) => apply('edit', (k) => svc.updateParticipant(id, k, editing!.id, input), 'Participant updated.')} />

      <Modal open={bulk} onClose={() => setBulk(false)} title="Add several people">
        <label className="lbl" htmlFor="bulk">One name per line</label>
        <textarea id="bulk" className="field" rows={7} value={bulkText} onChange={(e) => setBulkText(e.target.value)} placeholder={'Asha\nRohan\nPriya'} />
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn" onClick={() => setBulk(false)}>Cancel</button>
          <button className="btn btn-primary" onClick={bulkAdd} disabled={busy === 'bulk' || !bulkText.trim()}>Add all</button>
        </div>
      </Modal>

      <Modal open={!!withdraw} onClose={() => setWithdraw(null)} title={`Withdraw ${withdraw?.name ?? ''}?`}>
        <p className="text-sm">
          The repair engine will try to fix only the affected links. Their reveal link stops working immediately. If no valid repair exists you will be told and nothing changes.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn" onClick={() => setWithdraw(null)}>Cancel</button>
          <button className="btn btn-coral" onClick={() => withdraw && doWithdraw([withdraw.id])} disabled={busy === 'dropout'}>Withdraw &amp; repair</button>
        </div>
      </Modal>
    </Shell>
  );
}

/** Feasibility messages carry participant ids; show names instead. */
function renderNames(text: string, people: Participant[]): string {
  let out = text;
  for (const p of people) out = out.split(p.id).join(p.name);
  return out;
}
