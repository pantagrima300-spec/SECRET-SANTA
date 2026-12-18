import { expect, test, type Page } from '@playwright/test';
import { HttpSantaService } from '../../backend/src/services/httpService';

const API = 'http://localhost:4300';
const person = (page: Page, name: string) => page.locator('li span.font-bold').getByText(name, { exact: true });

async function newRoomWith(page: Page, names: string[]) {
  await page.goto('/new');
  await page.getByLabel('Room name').fill('Rules room');
  await page.getByLabel('Budget cap').fill('20');
  await page.getByRole('button', { name: /create/i }).last().click();
  await page.waitForURL(/\/room\//);
  await page.getByRole('button', { name: 'Bulk add' }).click();
  await page.getByLabel('One name per line').fill(names.join('\n'));
  await page.getByRole('button', { name: 'Add all' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  for (const n of names) await expect(person(page, n)).toBeVisible();
}
// SVG nodes are role=button with the participant's name as label
const node = (page: Page, name: string) => page.getByRole('group', { name: 'Participant exclusion graph' }).getByRole('button', { name, exact: true });

test('exclusion screen: add a both-ways rule, see it listed, remove it', async ({ page }) => {
  await newRoomWith(page, ['Ann', 'Ben', 'Cy', 'Di']);
  await expect(page.getByText('No rules yet')).toBeVisible();

  await node(page, 'Ann').click();
  await node(page, 'Ben').click();
  await page.getByRole('radio', { name: /both ways/i }).click();
  await page.getByRole('button', { name: /add no match rule/i }).click();
  await expect(page.getByText('NO MATCH rule added.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Rules (1)' })).toBeVisible();
  await expect(page.getByText('blocked both ways')).toBeVisible();

  // a one-way rule shows who cannot give to whom
  await node(page, 'Cy').click();
  await node(page, 'Di').click();
  await page.getByRole('radio', { name: /Cy ↛ Di/ }).click();
  await page.getByRole('button', { name: /add no match rule/i }).click();
  await expect(page.getByRole('heading', { name: 'Rules (2)' })).toBeVisible();
  await expect(page.getByText('Cy can’t give to Di')).toBeVisible();

  // the draw must honour both rules
  await page.getByRole('button', { name: /run constraint draw/i }).click();
  await expect(page.getByText(/draw complete/i)).toBeVisible();

  await page.getByRole('button', { name: 'Remove rule' }).first().click();
  await expect(page.getByRole('heading', { name: 'Rules (1)' })).toBeVisible();
});

test('exclusion screen: impossible rules are explained and nothing is drawn; rules freeze after lock', async ({ page }) => {
  await newRoomWith(page, ['Ann', 'Ben', 'Cy']);
  // with 3 people, blocking Ann<->Ben both ways leaves Ann and Ben both only able to give to Cy
  await node(page, 'Ann').click();
  await node(page, 'Ben').click();
  await page.getByRole('radio', { name: /both ways/i }).click();
  await page.getByRole('button', { name: /add no match rule/i }).click();
  await expect(page.getByRole('heading', { name: 'Rules (1)' })).toBeVisible();

  await page.getByRole('button', { name: /run constraint draw/i }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'No valid draw could be generated' });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Nothing was changed');
  await expect(page.getByText(/draw complete/i)).toHaveCount(0);

  // fix it: remove the rule, draw, lock, and the panel freezes
  await page.getByRole('button', { name: 'Remove rule' }).click();
  await page.getByRole('button', { name: /run constraint draw/i }).click();
  await expect(page.getByText(/draw complete/i)).toBeVisible();
  await page.getByRole('button', { name: /lock assignments/i }).click();
  await expect(page.getByText(/private reveal links are ready/i)).toBeVisible();
  await expect(page.getByText('Rules are frozen once assignments are locked.')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
});

test('full redraw: when no minimal repair exists, nothing changes until the organiser accepts a full redraw', async ({ page }) => {
  // Setup through the real API. Each person P00..P07 may only give to the next or the one after (ring),
  // which has exactly two valid draws: everyone +1, or everyone +2. If the draw is "+2", a withdrawal
  // has no minimal repair (the bridge would be +4) but the remaining 7 can be redrawn as a +1 ring.
  const N = 8;
  const names = Array.from({ length: N }, (_, i) => `P${String(i).padStart(2, '0')}`);
  const svc = new HttpSantaService(API);
  const { roomId, organiserKey } = await svc.createRoom({ title: 'Ring', exchangeDate: '2026-12-24', budgetCap: 10 });
  let snap = await svc.getRoom(roomId, organiserKey);
  for (const n of names) snap = await svc.addParticipant(roomId, organiserKey, { name: n });
  const id = Object.fromEntries(snap.participants.map((p) => [p.name, p.id])) as Record<string, string>;
  const nameOf = Object.fromEntries(snap.participants.map((p) => [p.id, p.name])) as Record<string, string>;
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < N; k++) {
      if (k === i || k === (i + 1) % N || k === (i + 2) % N) continue;
      snap = await svc.addExclusion(roomId, organiserKey, { a: id[names[i]!]!, b: id[names[k]!]!, bidirectional: false });
    }
  }
  // redraw until we get the "+2" draw (each attempt is a coin flip between the two valid draws)
  const isPlus2 = (a: Record<string, string>) => names.every((n, i) => nameOf[a[id[n]!]!] === names[(i + 2) % N]);
  let tries = 0;
  for (; tries < 40; tries++) {
    snap = await svc.draw(roomId, organiserKey, { expectedVersion: snap.room.version });
    if (isPlus2(snap.assignment!)) break;
  }
  expect(isPlus2(snap.assignment!), `no +2 draw in ${tries} tries`).toBe(true);
  await svc.lock(roomId, organiserKey, { expectedVersion: snap.room.version });

  await page.addInitScript(([rid, key]) => localStorage.setItem(`sss:organiser:${rid}`, key!), [roomId, organiserKey]);
  await page.goto(`/room/${roomId}`);
  await expect(person(page, 'P00')).toBeVisible();

  await page.getByRole('button', { name: 'Withdraw P00' }).click();
  await page.getByRole('button', { name: /withdraw & repair/i }).click();
  await expect(page.getByText('No minimal repair found. Nothing was changed.')).toBeVisible();
  await expect(page.getByText(/nothing was changed\. see details below/i)).toBeVisible();

  // server agrees: P00 is still active and the assignment is untouched
  const before = await svc.getRoom(roomId, organiserKey);
  expect(before.participants.find((p) => p.name === 'P00')!.status).toBe('active');
  expect(before.assignment).toEqual(snap.assignment);

  await page.getByRole('button', { name: /accept full redraw/i }).click();
  await expect(page.getByText('Withdrawal applied.')).toBeVisible();

  const after = await svc.getRoom(roomId, organiserKey);
  expect(after.participants.find((p) => p.name === 'P00')!.status).toBe('withdrawn');
  const a = after.assignment!;
  expect(Object.keys(a)).toHaveLength(N - 1);
  expect(Object.keys(a)).not.toContain(id['P00']);
  expect(Object.values(a)).not.toContain(id['P00']);
  // every remaining assignment follows the ring rules
  for (const [g, r] of Object.entries(a)) {
    const gi = names.indexOf(nameOf[g]!);
    expect([(gi + 1) % N, (gi + 2) % N]).toContain(names.indexOf(nameOf[r]!));
  }
});
