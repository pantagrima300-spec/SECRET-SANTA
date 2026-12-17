import {
  ServiceError,
  WISHLIST_CATEGORIES,
  type ParticipantInput,
  type RoomInput,
  type Wishlist,
  type WishlistCategory,
} from '../types/domain';

const bad = (msg: string): never => {
  throw new ServiceError('VALIDATION', msg);
};

const clean = (s: unknown, max: number, label: string, required = false): string => {
  if (s === undefined || s === null) {
    if (required) bad(`${label} is required.`);
    return '';
  }
  if (typeof s !== 'string') return bad(`${label} must be text.`);
  const t = s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (required && t.length === 0) bad(`${label} is required.`);
  if (t.length > max) bad(`${label} must be at most ${max} characters.`);
  return t;
};

export function validateWishlist(w: Partial<Wishlist> | undefined): Wishlist {
  const categories = [...new Set(w?.categories ?? [])] as WishlistCategory[];
  for (const c of categories) {
    if (!(WISHLIST_CATEGORIES as readonly string[]).includes(c)) bad(`Unknown wishlist category "${String(c)}".`);
  }
  const custom = (w?.custom ?? []).map((c) => clean(c, 60, 'Custom preference')).filter(Boolean);
  if (custom.length > 10) bad('At most 10 custom preferences.');
  return { categories, custom, note: clean(w?.note, 280, 'Note') };
}

export function validateParticipantInput(input: ParticipantInput) {
  const name = clean(input.name, 40, 'Name', true);
  const email = clean(input.email, 120, 'Email');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad('Email address looks invalid.');
  const tags = [...new Set((input.tags ?? []).map((t) => clean(t, 20, 'Tag')).filter(Boolean))];
  if (tags.length > 5) bad('At most 5 group tags.');
  return {
    name,
    email,
    avatar: clean(input.avatar, 8, 'Avatar'),
    tags,
    wishlist: validateWishlist(input.wishlist),
  };
}

export function validateRoomInput(input: RoomInput) {
  const title = clean(input.title, 60, 'Room title', true);
  const description = clean(input.description, 280, 'Description');
  const date = clean(input.exchangeDate, 10, 'Exchange date', true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) bad('Exchange date must be a valid date.');
  const budgetCap = Number(input.budgetCap);
  if (!Number.isFinite(budgetCap) || budgetCap <= 0 || budgetCap > 1_000_000) bad('Budget must be a positive number.');
  const currency = clean(input.currency ?? '$', 4, 'Currency') || '$';
  return { title, description, exchangeDate: date, budgetCap, currency };
}
