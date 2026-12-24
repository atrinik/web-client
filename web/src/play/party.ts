/** Health and mana in percent, at least 1. */
export interface Member { readonly name: string; readonly health: number; readonly mana: number }
export interface Listed { readonly name: string; readonly leader: string }

/** Who may take from what the party killed, by its name and in words. */
export const LOOT = {
  normal: 'Anyone may take it', leader: 'Only the leader may take it', owner: 'Only who earned the kill may take it',
  random: 'Everything goes to someone by chance', split: 'Shared out in turn, money evenly',
} as const;
export type Loot = keyof typeof LOOT;
