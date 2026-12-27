import { LayerKind, SUB_LAYERS, type MapObject } from './map.ts';

/**
 * What counts as a cover: whoever is behind it shows as an outline. Each word stands for all pictures whose name begins with it and
 * goes on with something else than a letter, and the longest one counts. A new thing in the maps needs a line here or in `SMALL`.
 */
const COVERS = `
  wall fwall flagwall roof fence grate gate door doorway curtain portcullis forcefield magic_wall chimney fireplace
  rock boulder waterfall_huge cave_pillar pillar statue angel_warrior ped obelisk dolmen stonehenge pyramid_slab dwarf_wheel dwarven_machine dwarven_statue
  dwarven_teleporter obstacle_volcano mine_passage crystal_blue crystal_green crystal_purple crystal_red crystal_white crystal_yellow
  tree au_tree lo_tree apple_tree orange_tree snowy cactus mushroom_giant
  stairs_red_up stairs_stone_up stairs_wood_up tent igloo wagon_big ballista cannon fountain sarcophagus tomb
  shelf locker cupboard ship ship_hull mast sail rudder tackelage
`;

/** What is too small to hide anybody, or lets one see through: it draws over people as always, but nobody behind it has an outline for it. */
const SMALL = `
  lantern lantern2 lantern2_magic lamp torch candle candle2 candlelight brazier glower oil_lamp campfire fire fire_cauld
  plant potted_plant pot_wall water_plant water_lily grain grassd_m tree_branch tree_cut tree_small tree_smalld tree_c mushroom straw thorns
  small_stones stone rock_alch skin crystal crystal_ball crystal_rune crystal_blue_s crystal_green_s crystal_purple_s crystal_red_s crystal_white_s crystal_yellow_s
  cave_deco pile_skulls bone bones chained_skel prison_deco spider_web web rubbish trash_wood wood_pile seashell starfish
  altar shrine throne bench chair couch bed bedpost hammock desk table drawers bar bank rack rows clock mirror mirror_big announcement marker
  sign dir_signs wallsign mailbox depositbox scarecrow target anvil forge kitchen kettle cauldron lab_cauld basin bath_tub
  bowl bowl1_full bucket_water metal_bucket keg barrel beer beer_barrel amphora urn pottery pumpkin basket box chest luggage minecart wagon_small tipper
  broom crowbar pipe pitchfork_item saw shovel wrench glue axle_grease piston lever switch_wall button well bollard compass quill_pen god_hammer cardinal_giant
  grave gravestone coffin corpse hole sewer sewer_wall ladder rope_up stairs_red_down stairs_stone_down stairs_wood_down stairs_spiral carpet bridge_wood
  exit portal magic_portal pool lava_blob stream fountain_stream floor floor_volcano sand_dm water_lt_m rune_fire fireflies blocked dummy
  ring_wall chains flag picture wmask fmask plant1_wall plant2_wall kitchen_plate_wall wall_blood wall_drain wall_well
  shelf_wall shelf1_wall shelf2_wall shelf3_wall shelf4_wall shelf5_wall shelf6_wall
  asteroid bullet burnout effect effect1 effect_explosion firebolt fog frostbolt holyword icestorm lightning magic_missile meteor negabolt probe raw_mana sparkle_lup wounds
`;

const words = (list: string) => list.trim().split(/\s+/);
const TABLE = new Map([...words(COVERS).map((word) => [word, true] as const), ...words(SMALL).map((word) => [word, false] as const)]);

/** Whether a picture of this name hides whoever is behind it, or nothing if the table does not know it. */
export function covers(name: string): boolean | undefined {
  for (let end = name.length; end > 0; end -= 1) {
    if (/[a-z]/i.test(name[end] ?? '')) continue;
    const found = TABLE.get(name.slice(0, end));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The same for something on the map. Of what the table does not know, only things that lie about and effects hide nobody. */
export function hides({ layer }: MapObject, name: string): boolean {
  const kind = layer % SUB_LAYERS;
  return kind === LayerKind.LIVING || (covers(name) ?? (kind !== LayerKind.ITEM && kind !== LayerKind.EFFECT));
}
