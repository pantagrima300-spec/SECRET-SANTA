/** Organiser keys and reveal-link vault, kept in this browser only. */
const okey = (roomId: string) => `sss:organiser:${roomId}`;
const vkey = (roomId: string) => `sss:links:${roomId}`;
const RECENT = 'sss:recent';

export const saveOrganiserKey = (roomId: string, key: string) => {
  localStorage.setItem(okey(roomId), key);
  const recent = getRecentRooms().filter((r) => r !== roomId);
  localStorage.setItem(RECENT, JSON.stringify([roomId, ...recent].slice(0, 8)));
};
export const getOrganiserKey = (roomId: string): string | null => localStorage.getItem(okey(roomId));
export const getRecentRooms = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT) ?? '[]') as string[];
  } catch {
    return [];
  }
};

export type LinkVault = Record<string, string>; // participantId -> raw token
export const getLinkVault = (roomId: string): LinkVault => {
  try {
    return JSON.parse(localStorage.getItem(vkey(roomId)) ?? '{}') as LinkVault;
  } catch {
    return {};
  }
};
export const saveLinks = (roomId: string, links: { participantId: string; token: string }[]) => {
  const v = getLinkVault(roomId);
  for (const l of links) v[l.participantId] = l.token;
  localStorage.setItem(vkey(roomId), JSON.stringify(v));
};
export const dropLink = (roomId: string, participantId: string) => {
  const v = getLinkVault(roomId);
  delete v[participantId];
  localStorage.setItem(vkey(roomId), JSON.stringify(v));
};

export const revealUrl = (token: string) => `${window.location.origin}/reveal/${token}`;
