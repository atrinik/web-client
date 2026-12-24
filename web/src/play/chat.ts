export type Tab = 'all' | 'chat' | 'game';
/** Whether a kind of message belongs to a tab. This client's own notes, 0, and those for everyone, 1, belong to all. */
export const shows = (tab: Tab, kind: number): boolean => tab === 'all' || kind < 2 || (tab === 'chat') === (kind >= 3);
