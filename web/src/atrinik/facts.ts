/** What the page says about an item, in plain words. */
import { Item_Curse, ItemGroup, ItemUse, Slot, Spell_Aim, type Fact, type Item, type ItemDetails, type Spell } from '@atrinik/play-protocol';
import { kilograms } from '../play/items.ts';

/** The groups in the order of the window. */
export const GROUPS: readonly (readonly [group: ItemGroup, name: string])[] = [
  [ItemGroup.WEAPONS, 'Weapons'], [ItemGroup.CLOTHING, 'Clothing'], [ItemGroup.JEWELLERY, 'Jewellery'], [ItemGroup.MAGIC, 'Magic'], [ItemGroup.POTIONS, 'Potions'],
  [ItemGroup.FOOD, 'Food'], [ItemGroup.VALUABLES, 'Valuables'], [ItemGroup.BOOKS, 'Books'], [ItemGroup.TOOLS, 'Tools'],
  [ItemGroup.MATERIALS, 'Materials and other things'], [ItemGroup.KEYS, 'Keys and quest items'],
];
const NAMES = new Map(GROUPS);
/** The group of an item; one that this page does not know counts as materials. */
export const groupOf = ({ group }: Pick<Item, 'group'>): ItemGroup => (NAMES.has(group) ? group : ItemGroup.MATERIALS);
export const groupName = (group: ItemGroup): string => (NAMES.get(group) ?? NAMES.get(ItemGroup.MATERIALS)!).toLowerCase();

/** What the coins are worth in copper, by the world's own definitions. */
const COINS = [[100_000_000n, 'amber'], [10_000_000n, 'mithril'], [1_000_000n, 'jade'], [10_000n, 'gold'], [100n, 'silver'], [1n, 'copper']] as const;
/** An amount of money as the fewest coins. */
export function coins(copper: bigint): string {
  const parts: string[] = [];
  let left = copper;
  for (const [worth, name] of COINS) {
    if (left >= worth) parts.push(`${(left / worth).toLocaleString('en')} ${name}`);
    left %= worth;
  }
  return parts.join(', ') || 'none';
}

/** A price in thousandths of a copper coin, exactly. */
export function priceOf(price: bigint): string {
  const [whole, rest] = [price / 1000n, Number(price % 1000n)];
  if (rest === 0) return coins(whole);
  const [silver, copper] = [whole - (whole % 100n), Number(whole % 100n) + rest / 1000];
  return `${silver > 0n ? `${coins(silver)}, ` : ''}${copper.toLocaleString('en', { maximumFractionDigits: 3 })} copper`;
}

const signed = (value: string): string => (value.startsWith('-') ? value : `+${value}`);
const words = (name: string): string => name.replace(/^skill_/, '').replaceAll('_', ' ');
/** How each fact reads, by the names of `docs/WORLD_FIELDS.md` in `atrinik/content`. Those that are missing are left out. */
const FACTS: Readonly<Record<string, (value: string) => string>> = {
  'requires.level': (value) => `needs level ${value}`, 'requires.minimum_level': (value) => `needs level ${value}`, 'requires.skill': (value) => `needs the skill ${words(value)}`,
  item_power: (value) => `item power ${value}`, enchantment: (value) => `enchantment ${signed(value)}`,
  'weapon.damage': (value) => `damage ${value}`, 'weapon.hit_bonus': (value) => `to hit ${signed(value)}`, 'weapon.attack_delay_seconds': (value) => `one attack in ${value} s`,
  'weapon.range': (value) => `reaches ${value} tiles`, 'weapon.ammunition_type': (value) => `shot with or as ${value}`, 'weapon.is_two_handed': () => 'two-handed', 'weapon.is_thrown': () => 'to throw',
  'armor.speed_limit_per_second': (value) => `at most ${value} actions a second`,
  'bonus.absorb_percent': (value) => `absorbs ${value} %`, 'bonus.armor_class': (value) => `armour class ${signed(value)}`, 'bonus.block': (value) => `block ${signed(value)}`,
  'bonus.damage': (value) => `damage ${signed(value)}`, 'bonus.hit_bonus': (value) => `to hit ${signed(value)}`,
  'bonus.is_blinded': () => 'blinds you', 'bonus.is_stealthy': () => 'makes you quiet', 'bonus.reflects_missiles': () => 'reflects missiles', 'bonus.reflects_spells': () => 'reflects spells',
  'bonus.saves_life_once': () => 'saves your life once', 'bonus.sees_in_dark': () => 'lets you see in the dark', 'bonus.sees_invisible': () => 'shows what is invisible', 'bonus.sees_through_walls': () => 'lets you see through walls nearby',
  'bonus.attuned_spell_paths': (value) => `better at spells of ${words(value)}`, 'bonus.repelled_spell_paths': (value) => `worse at spells of ${words(value)}`,
  ...Object.fromEntries(['constitution', 'dexterity', 'intelligence', 'power', 'strength', 'speed', 'max_health', 'max_mana', 'health_regeneration', 'mana_regeneration'].map((name) => [`bonus.${name}`, (value: string) => `${words(name).replace('max', 'most')} ${signed(value)}`])),
  'food.health_restored': (value) => `gives back ${value} health`, 'food.mana_restored': (value) => `gives back ${value} mana`, 'food.nutrition': (value) => `feeds ${value}`,
  'light.fuel': (value) => `fuel ${value}`, 'light.fuel_capacity': (value) => `holds ${value} fuel`, refill_amount: (value) => `refills ${value}`,
};
function factOf({ name, value }: Fact): string[] {
  const told = value.case === 'text' ? value.value : value.case === 'number' ? (value.value / 1000).toLocaleString('en', { maximumFractionDigits: 3 }) : '';
  if (told === '') return [];
  const kind = /^(attack|protection)\.([a-z_]+)$/.exec(name);
  if (kind) return [kind[1] === 'attack' ? `${words(kind[2]!)} attack ${told} %` : `protects from ${words(kind[2]!)} ${told} %`];
  return Object.hasOwn(FACTS, name) ? [FACTS[name]!(told)] : [];
}

const isMoney = ({ copper }: Item): boolean => copper > 0n;
export const nameOf = (item: Item): string => {
  if (isMoney(item)) return 'money';
  const name = item.count > 1 && item.plural !== '' ? item.plural : item.name;
  return item.givenName === '' ? name : `${name} “${item.givenName}”`;
};
export const calledOf = (item: Item): string => (isMoney(item) ? `money: ${coins(item.copper)}` : item.count > 1 ? `${item.count} ${nameOf(item)}` : nameOf(item));

/** The same as if there were only one of it. */
export const onePiece = (item: Item): Item => (item.count > 1 ? { ...item, count: 1 } : item);

/** What a dye is called; the world names it, so it can be anything. */
export const dyeName = (name: string): string => name.replaceAll('_', ' ');
/** A colour as the server tells it, for a style sheet; nothing if there is none. */
export const colorOf = (colour: number | undefined): string | undefined => (colour ? `#${(colour & 0xff_ffff).toString(16).padStart(6, '0')}` : undefined);
export const dyesOf = ({ dyes }: Item): readonly string[] => [...new Set(dyes.filter((name) => name !== '').map(dyeName))];
/** The colours of the dyes on an item. The picture of a pot shows its own. */
export const spotsOf = ({ dyes, dyeColours }: Item): readonly string[] => [...new Set(dyes.map((name, at) => (name === '' ? 0 : dyeColours[at])).flatMap((colour) => colorOf(colour) ?? []))];
export const listed = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? 'none');

/** Everything worth telling about an item besides its name; more once the server has said more. */
export function factsOf(item: Item, details?: ItemDetails): string[] {
  const { grams, count, bag, curse, dye } = item;
  const dyes = dyesOf(item);
  if (isMoney(item)) return [];
  return [
    ...(grams > 0 ? [kilograms(grams * count)] : ['weighs nothing']),
    ...(item.isUnusable ? ['no longer of any use'] : item.identified ? [] : ['not identified']),
    ...(item.qualityPercent > 0 && item.fits !== Slot.UNSPECIFIED ? [`quality ${item.qualityPercent}`, `condition ${item.conditionPercent}`] : []),
    ...(item.isMagical ? ['magical'] : []), ...(curse === Item_Curse.DAMNED ? ['damned'] : curse === Item_Curse.CURSED ? ['cursed'] : []),
    ...(item.isLit ? ['lit'] : []),
    ...(dyes.length > 0 ? [`dyed ${listed(dyes)}`] : []), ...(dye ? [`the dye ${dyeName(dye.name)}, for ${dye.forMetal ? 'metal' : 'cloth, leather and wood'}`] : []),
    ...(bag ? [`what is in it weighs ${bag.weightPercent} %`, bag.onlyFor === ItemGroup.UNSPECIFIED ? 'for one group of things' : `only for ${groupName(bag.onlyFor)}`] : []),
    ...(item.cannotBeDropped ? ['cannot be dropped'] : []),
    ...(details?.facts.flatMap(factOf) ?? []),
    ...(details && details.copper > 0n ? [`worth ${coins(details.copper)}${count > 1 ? ' each' : ''}`] : []),
  ];
}

export const USES: Readonly<Partial<Record<ItemUse, string>>> = { [ItemUse.EAT]: 'Eat', [ItemUse.DRINK]: 'Drink', [ItemUse.READ]: 'Read', [ItemUse.LIGHT]: 'Light' };

/** What is worth telling about a spell. */
export const spellFacts = ({ mana, aim, tiles }: Pick<Spell, 'mana' | 'aim' | 'tiles'>): string[] => [
  ...(mana > 0 ? [`takes ${mana} mana`] : []), ...(aim === Spell_Aim.LINE ? ['flies straight ahead'] : aim === Spell_Aim.PLAYER ? ['for you or another player'] : []), ...(tiles > 0 ? [`reaches ${tiles} tiles`] : []),
];
