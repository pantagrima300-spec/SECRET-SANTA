import { getService } from './service';
import { saveOrganiserKey } from './keys';
import type { ParticipantInput } from '@shared/types/domain';

const PEOPLE: (ParticipantInput & { couple?: number })[] = [
  { name: 'Aarav', avatar: '🎅', tags: ['Family'], wishlist: { categories: ['Books', 'Technology'], custom: ['Mechanical keyboard keycaps'], note: 'Anything cozy for winter reading.' } },
  { name: 'Meera', avatar: '🧝', tags: ['Family'], wishlist: { categories: ['Skincare', 'Stationery'], custom: ['Washi tape'], note: 'Pastel colours please!' } },
  { name: 'Kabir', avatar: '🦌', tags: ['Roommates'], wishlist: { categories: ['Gaming', 'Snacks'], custom: [], note: 'No spicy snacks.' } },
  { name: 'Zoya', avatar: '⛄', tags: ['Roommates'], wishlist: { categories: ['Handmade Gifts', 'Home Decor'], custom: ['Candles'], note: '' } },
  { name: 'Ishaan', avatar: '🍪', tags: ['Friends'], wishlist: { categories: ['Clothing', 'Snacks'], custom: ['Wool socks'], note: 'Size M.' } },
  { name: 'Tara', avatar: '🎄', tags: ['Friends'], wishlist: { categories: ['Books', 'Handmade Gifts'], custom: [], note: 'Surprise me.' } },
];

/** Deterministic demo fixture: 6 people, two couples who must not draw each other. Uses the real service. */
export async function createDemoRoom(): Promise<string> {
  const svc = getService();
  const { roomId, organiserKey } = await svc.createRoom({
    title: 'Winter Hacks Office Exchange',
    description: 'Demo room with sample participants and exclusion rules.',
    exchangeDate: '2026-12-24',
    budgetCap: 25,
    currency: '$',
  });
  saveOrganiserKey(roomId, organiserKey);
  let snap = await svc.getRoom(roomId, organiserKey);
  for (const p of PEOPLE) snap = await svc.addParticipant(roomId, organiserKey, p);
  const id = (name: string) => snap.participants.find((p) => p.name === name)!.id;
  await svc.addExclusion(roomId, organiserKey, { a: id('Aarav'), b: id('Meera'), bidirectional: true });
  await svc.addExclusion(roomId, organiserKey, { a: id('Kabir'), b: id('Zoya'), bidirectional: true });
  await svc.addExclusion(roomId, organiserKey, { a: id('Ishaan'), b: id('Tara'), bidirectional: false });
  return roomId;
}
