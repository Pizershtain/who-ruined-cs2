import { equipmentIconPaths } from './equipment-icon-paths.js';

type EquipmentIcon = keyof typeof equipmentIconPaths;
type Equipment = { inventory: string[] | null; active: string | null };

const equipmentGroups: Record<EquipmentIcon, readonly string[]> = {
  ak: ['ak47'],
  rifle: ['m4a1', 'm4a1s', 'm4a1silencer', 'm4a4', 'aug', 'sg553', 'sg556', 'galil', 'galilar'],
  famas: ['famas'],
  sniper: ['awp', 'ssg08', 'scar20', 'g3sg1'],
  glock: ['glock', 'glock18'],
  silenced: ['usps', 'usp', 'uspsilencer'],
  pistol: ['p2000', 'hkp2000', 'p250', 'fiveseven', 'cz75', 'cz75auto', 'dualberettas', 'elite'],
  deagle: ['deagle', 'deserteagle'],
  revolver: ['r8', 'r8revolver', 'revolver'],
  tec9: ['tec9'],
  mac10: ['mac10'],
  mp5: ['mp5', 'mp5sd', 'mp7', 'mp9', 'ump45', 'bizon', 'ppbizon'],
  p90: ['p90'],
  shotgun: ['nova', 'xm1014', 'mag7', 'sawedoff'],
  mg: ['negev', 'm249'],
  knife: ['bayonet', 'm9bayonet', 'karambit', 'kukri', 'widowmaker'],
  flash: ['flashbang'],
  he: ['hegrenade', 'highexplosivegrenade'],
  smoke: ['smokegrenade', 'smoke'],
  molotov: ['molotov'],
  incendiary: ['incgrenade', 'incendiarygrenade'],
  decoy: ['decoy', 'decoygrenade'],
  bomb: ['c4'],
  taser: ['taser', 'zeusx27'],
  kit: ['defuser', 'defusekit', 'cutters'],
  vest: ['kevlar', 'vest', 'kevlarvest'],
  helmet: ['helmet', 'vesthelm', 'kevlarhelmet'],
};
const byName = new Map(Object.entries(equipmentGroups).flatMap(([icon, names]) => names.map(name => [name, icon as EquipmentIcon] as const)));
const paths = new Map<EquipmentIcon, Path2D>();
const images = new Map<EquipmentIcon, HTMLImageElement>();
const artwork = {
  silenced: '/who-ruined/interface/equipment/silenced.png',
  smoke: '/who-ruined/interface/equipment/smoke.png',
} as const;

export function replayEquipmentImage(icon: EquipmentIcon): string | undefined {
  return icon === 'silenced' || icon === 'smoke' ? artwork[icon] : undefined;
}

export function preloadEquipmentImages() {
  for (const icon of ['silenced', 'smoke'] as const) {
    if (images.has(icon)) continue;
    const image = new Image();
    image.src = artwork[icon];
    images.set(icon, image);
  }
}
const aliases = new Map([
  ['c4explosive', 'c4'],
  ['glock', 'glock18'], ['m4a1', 'm4a4'], ['m4a1silencer', 'm4a1s'], ['uspsilencer', 'usps'],
  ['knife', 'standardknife'], ['knifet', 'standardknife'], ['hegrenade', 'highexplosivegrenade'],
  ['incgrenade', 'incendiarygrenade'], ['decoy', 'decoygrenade'], ['deagle', 'deserteagle'],
  ['usp', 'usps'], ['hkp2000', 'p2000'], ['cz75a', 'cz75auto'], ['cz75', 'cz75auto'],
  ['sg553', 'sg556'], ['galil', 'galilar'], ['ppbizon', 'bizon'], ['mp5', 'mp5sd'],
  ['r8revolver', 'revolver'], ['r8', 'revolver'], ['zeusx27', 'taser'],
]);

export function resolveEquipment(name: string) {
  const item = name.trim().toLowerCase().replace(/^weapon_/, '').replace(/[^a-z0-9]/g, '');
  const key = aliases.get(item) ?? item;
  const icon = key.includes('knife') ? 'knife' : byName.get(key);
  return { key, icon };
}

export function activeReplayEquipmentIcon(active: string | null): EquipmentIcon | undefined {
  return active ? resolveEquipment(active).icon : undefined;
}

export function inventoryBombCarrier(snapshots: ReadonlyMap<number, Equipment>): number | null {
  let carrier: number | null = null;
  for (const [index, equipment] of snapshots) {
    if (activeReplayEquipmentIcon(equipment.active) !== 'bomb'
      && !equipment.inventory?.some(item => resolveEquipment(item).icon === 'bomb')) continue;
    if (carrier !== null) return null;
    carrier = index;
  }
  return carrier;
}

export function replayEquipmentItems(equipment: Equipment) {
  const active = equipment.active ? resolveEquipment(equipment.active) : null;
  const inventory = (equipment.inventory ?? []).map(resolveEquipment);
  const activeIndex = active ? inventory.findIndex(item => item.key === active.key) : -1;
  return [
    ...(active?.icon ? [{ icon: active.icon, active: true }] : []),
    ...inventory.flatMap((item, index) => item.icon && index !== activeIndex ? [{ icon: item.icon, active: false }] : []),
  ];
}

export function drawReplayEquipmentIcon(ctx: CanvasRenderingContext2D, icon: EquipmentIcon, x: number, y: number, size: number): void {
  const image = images.get(icon);
  if (image?.complete && image.naturalWidth) {
    ctx.drawImage(image, x, y, size, size);
    return;
  }
  let outline = paths.get(icon);
  if (!outline) {
    outline = new Path2D(equipmentIconPaths[icon]);
    paths.set(icon, outline);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 512, size / 512);
  ctx.fill(outline);
  ctx.restore();
}
