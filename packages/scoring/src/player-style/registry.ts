import { multiKillBuckets, type PlayerStyleMeasurement, type PlayerStyleScope, type PlayerStyleUnit } from '@who-ruined/contracts';

export type MetricDefinition = Readonly<{
  id: string;
  formulaVersion: PlayerStyleMeasurement['formulaVersion'];
  group: string;
  tier: 'A' | 'B' | 'C';
  category: string;
  unit: PlayerStyleUnit;
  label: Readonly<{ namespace: 'match'; key: string; defaultValue: string }>;
  formula: string;
  direction: 'HIGHER' | 'LOWER' | 'STYLE';
  source: PlayerStyleMeasurement['source'];
  scopes: readonly PlayerStyleScope[];
  sides: readonly ('T' | 'CT')[];
  completeness: string;
  evidenceKinds: readonly string[];
  duplicates: string;
  radar: boolean;
  role: boolean;
  implemented: boolean;
}>;

type Metric = readonly [id: string, label: string, unit: PlayerStyleUnit, formula: string, direction?: MetricDefinition['direction'], labelKey?: string | undefined];
type Options = { scopes?: PlayerStyleScope[]; sides?: ('T' | 'CT')[]; implemented?: boolean; radar?: boolean; role?: boolean; duplicates?: string };
const ALL = ['MATCH', 'T', 'CT'] as const;
const SIDES = ['T', 'CT'] as const;
const registry: MetricDefinition[] = [];
const metre = 'Matching alive snapshots and verified coordinate transform';
const deaths = ['PLAYER_DEATH'];
const hurts = ['PLAYER_HURT'];
const blinds = ['PLAYER_BLIND'];
const objectives = ['BOMB_PLANTED', 'BOMB_DEFUSED', 'BOMB_EXPLODED'];
const gear = ['ECONOMY_SNAPSHOT', 'EQUIPMENT_OBSERVATION'];
const deathScope = 'Valid LIVE round, compatible participant scope and known death identities';
const hpScope = 'Valid participating rounds and consistent effective-HP ledger; independently proven sums may survive';
const flashScope = 'Observed blind stream, known roster relation and known duration for duration metrics';
const gearScope = 'Unique bound observation for player and round; each property has its own availability';
const roundScope = 'Bound verified round starts, exact LIVE state transitions and confirmed terminal evidence';
const capture = 'Explicit positive observation or independently verified capture for a zero';
const matchOnly = { scopes: ['MATCH'] as PlayerStyleScope[] };
const later = { implemented: false };
const historic = { ...matchOnly, role: false };

function formulaVersion(id: string): MetricDefinition['formulaVersion'] {
  const updated = currentFormulas.has(id) || currentFormulaGroups.some(group => id.startsWith(group));
  return updated ? '2' : '1';
}
const currentFormulas = new Set([
  'role.entry', 'role.second', 'role.fire.follow',
  'combat.headshot.share', 'death.traded.rate.canonical', 'utility.effect.linked.rate.flash', 'utility.impact.peruse.flash',
  'economy.weapon.carryover.observed', 'survival.verified', 'survival.late.exposure', 'phase.postplant.rounds',
  'objective.attempt.completion', 'postplant.conversion.verified',
]);
const currentFormulaGroups = [
  'combat.weapon.killshare.', 'open.duel.', 'open.contact.', 'multikill.rounds.', 'utility.use.rate.', 'utility.type.share.',
  'utility.opening.use.', 'weapon.freeze.share.', 'round.recovery.', 'round.lead.', 'round.kills.',
  'phase.kill.rate.', 'phase.damage.rate.', 'clutch.opportunities.', 'clutch.progress.', 'clutch.conversion.',
];

function add(group: string, tier: MetricDefinition['tier'], category: string, source: MetricDefinition['source'],
  completeness: string, evidenceKinds: readonly string[], metrics: readonly Metric[], options: Options = {}): void {
  for (const [id, label, unit, formula, direction = 'HIGHER', labelKey = 'player-style.' + id] of metrics) {
    registry.push(Object.freeze({
      id, formulaVersion: formulaVersion(id), group, tier, category, source, completeness, evidenceKinds, unit, formula, direction,
      label: Object.freeze({ namespace: 'match' as const, key: labelKey, defaultValue: label }),
      scopes: options.scopes ?? ALL, sides: options.sides ?? SIDES, duplicates: options.duplicates ?? category,
      radar: options.radar ?? tier !== 'C', role: options.role ?? tier !== 'C',
      implemented: options.implemented ?? tier !== 'C',
    }));
  }
}

add('basic-counts', 'A', 'combat', 'M2', deathScope, deaths, [
  ['kills.m2', 'Kills', 'COUNT', 'Stored enemy eliminations'], ['deaths.m2', 'Deaths', 'COUNT', 'Stored attributed deaths', 'LOWER'],
  ['assists.m2', 'Assists', 'COUNT', 'Stored attributed assists'],
], { role: false });
add('ratios', 'A', 'combat', 'NORMALIZED_EVENTS', deathScope, deaths, [
  ['kd.verified', 'K/D', 'RATIO', 'Verified kills / deaths'],
]);
add('ratios', 'A', 'combat', 'M2', deathScope, deaths, [['kda.m2', 'KDA ratio', 'RATIO', '(M2 kills + assists) / deaths', 'HIGHER', 'metrics-kda']], { role: false });
add('damage-m2', 'A', 'damage', 'M2', 'Stored M2 HP ledger and coverage', hurts, [
  ['damage.enemy.m2', 'Enemy damage (M2)', 'HP', 'Stored M2 capped enemy health damage'],
  ['damage.team.m2', 'Team damage (M2)', 'HP', 'Stored M2 capped friendly health damage', 'LOWER', 'metrics-team-damage'],
], historic);
add('damage-verified', 'A', 'damage', 'NORMALIZED_EVENTS', hpScope, hurts, [
  ['damage.enemy.verified', 'Verified enemy damage', 'HP', 'Sum of verified effective enemy HP damage'],
  ['adr.verified', 'ADR', 'HP_PER_ROUND', 'Observed effective enemy HP damage / valid rounds played'],
]);
add('damage-verified', 'A', 'damage', 'M2', 'Stored M2 denominator', hurts, [['adr.m2', 'ADR (M2)', 'HP_PER_ROUND', 'M2 enemy damage / M2 roundsPlayed']], historic);
add('kast-survival', 'A', 'participation', 'MEASURED_STATS', 'Same measured KAST numerator and denominator', deaths, [
  ['kast.verified', 'KAST', 'PERCENT', '100 × positive K/A/S/T rounds / valid rounds played'],
], matchOnly);
add('kast-survival', 'A', 'participation', 'M2', 'Stored M2 observations', deaths, [
  ['kast.m2', 'KAST (M2)', 'PERCENT', '100 × M2 K/A/S/T rounds / M2 roundsPlayed'],
  ['survival.m2', 'Rounds without a recorded death', 'COUNT', 'M2 rounds without a live death', 'STYLE', 'metrics-survived'],
], historic);
add('opening-m2', 'A', 'opening', 'M2', deathScope, deaths, [
  ['open.kills.m2', 'Opening kills (M2)', 'COUNT', 'First enemy death by M2 event order: attacker', 'HIGHER', 'opening-kills'],
  ['open.deaths.m2', 'Opening deaths (M2)', 'COUNT', 'First enemy death by M2 event order: victim', 'LOWER', 'opening-deaths'],
]);
add('trade-m2', 'A', 'trade', 'M2', deathScope, deaths, [
  ['trade.kills.m2', 'Trades (M2)', 'COUNT', 'Stored M2 greedy revenge kills', 'HIGHER', 'trades'],
  ['trade.deaths.m2', 'Deaths traded (M2)', 'COUNT', 'Stored M2 traded deaths', 'STYLE', 'metrics-deaths-traded'],
  ['death.untraded.m2', 'Untraded deaths (M2)', 'COUNT', 'M2 deaths minus traded deaths', 'LOWER', 'metrics-untraded'],
  ['trade.participation.m2', 'Trade participation (M2)', 'COUNT', 'M2 revenge kills plus traded deaths', 'STYLE', 'metrics-trade-participation'],
], historic);
add('multikills', 'A', 'multikill', 'M2', deathScope, deaths, [
  ...multiKillBuckets.map(({ metricId, count }): Metric => [metricId, (count === 5 ? '5plus' : count) + '-kill rounds', 'COUNT', 'Rounds in the corresponding enemy-kill bucket']),
]);
add('multikills', 'A', 'multikill', 'FIXED_RADAR', deathScope, deaths, [
  ['multikill.rate.fixed', 'Multi-kill rounds', 'PER_10_ROUNDS', '10 × rounds with 2+ kills / verified rounds'],
], matchOnly);
add('clutch-m2', 'A', 'clutch', 'M2', 'M2 roster/death reconstruction and known winner', deaths, [
  ...[1,2,3,4,5].map((n): Metric => ['clutch.wins.1v' + n + '.m2', '1v' + n + ' clutch wins (M2)', 'COUNT', 'Stored M2 clutch wins for the bracket']),
], historic);
add('clutch-m2', 'A', 'clutch', 'FIXED_RADAR', deathScope, deaths, [
  ['clutch.points.fixed', 'Fixed radar clutch points', 'POINTS', 'Weighted M2 clutch wins from the fixed radar'],
  ['clutch.wins.fixed', 'Fixed radar clutch wins', 'PER_10_ROUNDS', '10 × fixed clutch wins / verified rounds'],
], matchOnly);
add('kill-context-m2', 'A', 'context', 'M2', 'Known per-event alive counts, distinct from canonical before/after state', deaths, [
  ['kill.context.lead.m2', 'Kills with numerical advantage (M2)', 'COUNT', 'Kills with recorded friendly alive count > opposing count'],
  ['kill.context.deficit.m2', 'Kills outnumbered (M2)', 'COUNT', 'Kills with recorded friendly alive count < opposing count'],
]);
add('harm-counts', 'A', 'harm', 'NORMALIZED_EVENTS', deathScope, deaths, [
  ['teamkills.m2', 'Team kills', 'COUNT', 'Live attributable friendly deaths', 'LOWER', 'metrics-team-kills'],
  ['suicides.m2', 'Suicides', 'COUNT', 'Live deaths with explicit suicide flag', 'STYLE'],
]);
const utility = ['flash', 'he', 'fire', 'smoke'] as const;
const utilityEvents = ['FLASH_DETONATE', 'HE_DETONATE', 'INFERNO_START', 'SMOKE_DETONATE'];
add('utility-use-m2', 'A', 'utility-use', 'NORMALIZED_EVENTS', capture, utilityEvents,
  utility.map(type => ['utility.use.' + type + '.m2', type + ' uses', 'COUNT', 'Recorded owned detonation or inferno start', 'STYLE']));
add('blind-m2', 'A', 'flash', 'NORMALIZED_EVENTS', flashScope, blinds,
  ['enemy', 'team'].flatMap(rel => ([
    ['utility.blind.count.' + rel + '.m2', rel + ' blind events', 'COUNT', 'Attributed blind event count', rel === 'team' ? 'LOWER' : 'HIGHER'],
    ['utility.blind.seconds.' + rel + '.m2', rel + ' blind seconds', 'SECONDS', 'Sum of recorded nonnegative blindDuration, with overlaps', rel === 'team' ? 'LOWER' : 'HIGHER'],
  ] satisfies Metric[])));
add('utility-damage-m2', 'A', 'utility-damage', 'M2', 'Legacy effective damage field and confirmed coverage', hurts,
  ['he','fire'].flatMap(type => ['enemy','team'].map((relation): Metric =>
    ['utility.damage.' + type + '.' + relation + '.m2', type + ' ' + relation + ' damage (M2)', 'HP', 'Stored M2 utility HP by type and relation', relation === 'team' ? 'LOWER' : 'HIGHER'])), historic);
add('utility-damage-m2', 'A', 'utility-damage', 'NORMALIZED_EVENTS', hpScope, hurts,
  ['he','fire'].flatMap(type => ['enemy','team'].map((relation): Metric =>
    ['utility.damage.' + type + '.' + relation + '.verified', type + ' ' + relation + ' damage', 'HP', 'Verified utility HP by type and relation', relation === 'team' ? 'LOWER' : 'HIGHER'])));
add('assists', 'A', 'assists', 'FIXED_RADAR', deathScope, deaths, [
  ['assists.nonflash.fixed', 'Non-flash assists', 'PER_10_ROUNDS', '10 × fixed non-flash assists / verified rounds'],
], matchOnly);
add('assists', 'A', 'assists', 'NORMALIZED_EVENTS', deathScope, deaths, [
  ['assists.flash.m2', 'Flash assists', 'COUNT', 'Confirmed recorded flash-assisted kill'],
]);
for (const [action, side, key] of [['plant','T','metrics-plants'],['defuse','CT','metrics-defuses'],['explosion','T',null]] as const) {
  add('objectives', 'A', 'objective', 'NORMALIZED_EVENTS', capture, objectives, [
    ['objective.bomb.' + action + '.m2', 'Bomb ' + action + 's', 'COUNT', 'Attributed LIVE bomb ' + action, 'STYLE', key ?? undefined],
  ], side ? { sides: [side] } : {});
}
add('objectives', 'A', 'objective', 'H3_SEED', 'Bound hostage supplement, complete round boundaries for negative evidence', ['HOSTAGE_RESCUED'], [
  ['objective.hostage.rescue.verified', 'Hostages rescued', 'COUNT', 'Confirmed captive rescues', 'STYLE'],
], { sides: ['CT'] });
add('economy-m2', 'A', 'economy', 'M2', gearScope, gear, [
  ['economy.freeze.total.m2', 'Equipment value across freeze snapshots', 'USD', 'Stored sum of observed values', 'STYLE', 'metrics-equipment'],
  ['economy.freeze.rounds.m2', 'Rounds with equipment snapshots', 'COUNT', 'Stored count of unique observed rounds', 'STYLE', 'metrics-equipment-rounds'],
], historic);
const families = ['COMBAT','SUPPORT','DEATH_RELATED','DIRECT_HARM','CONTEXT','OBJECTIVES','ROUND_IMPACT'] as const;
add('stored-awards', 'A', 'rating', 'H3_RATING', 'Exact stored H3 report or EVP binding', [], [
  ['rating.h3', 'H3 rating', 'POINTS', 'Stored H3 score'],
  ...families.map((name): Metric => ['rating.h3.family.' + name.toLowerCase(), name + ' attribution', 'POINTS', 'Stored final family attribution']),
], { ...historic, radar: false });
const specializations = ['flash-support','non-flash-assist-support','trade-specialist','clutch-specialist','multikill-specialist','entry-specialist','utility-damage-specialist','objective-specialist'];
add('stored-awards', 'A', 'award', 'EVP', 'Validated stored EVP result and specialization', [],
  specializations.map(name => ['award.evp.'+name, name + ' EVP strength', 'POINTS', 'Stored strength for a confirmed awarded specialization']), { ...historic, radar: false });

add('round-rates', 'B', 'combat', 'NORMALIZED_EVENTS', deathScope, deaths, [
  ['combat.kpr.verified','Kills per round','PER_ROUND','Established kills / all played rounds'],
  ['combat.dpr.verified','Deaths per round','PER_ROUND','Established deaths / all played rounds','LOWER'],
  ['combat.apr.verified','Assists per round','PER_ROUND','Established assists / all played rounds'],
]);
add('round-rates', 'B', 'combat', 'MEASURED_STATS', 'Saved compatible per-output numerator and denominator', deaths, [
  ['combat.kpr.measured','Measured kills per round','PER_ROUND','Published verified kills / published eligible rounds'],
  ['combat.dpr.measured','Measured deaths per round','PER_ROUND','Published verified deaths / published eligible rounds','LOWER'],
  ['combat.apr.measured','Measured assists per round','PER_ROUND','Published verified assists / published eligible rounds'],
], matchOnly);
add('trade-m2', 'A', 'trade', 'MEASURED_STATS', deathScope, deaths, [
  ['trade.kills.m2.measured','Measured trades (M2)','COUNT','M2 trade facts in published eligible rounds'],
], matchOnly);
add('blind-m2', 'A', 'flash', 'MEASURED_STATS', flashScope, blinds, [
  ['utility.blind.count.enemy.measured','Measured enemy blind events','COUNT','Enemy blind events in published eligible rounds'],
], matchOnly);
add('headshots', 'B', 'precision', 'NORMALIZED_EVENTS', 'Known headshot flag on confirmed enemy kill', deaths, [
  ['combat.headshot.share','Headshot percentage','PERCENT','100 × established headshot kills / all established enemy kills'],
  ['combat.headshot.kills','Headshot kills','COUNT','Enemy kills with explicit headshot flag'],
]);
export const weaponClasses = ['awp','ssg08','auto-sniper','rifle','pistol','smg','shotgun','machine-gun','knife','grenade','taser'] as const;
type WeaponClass = typeof weaponClasses[number];
add('weapon-kills', 'B', 'weapon', 'NORMALIZED_EVENTS', 'Confirmed enemy kill with recognized damage cause/weapon class', deaths,
  weaponClasses.flatMap(name => ([
    ['combat.weapon.kills.'+name, name+' kills','COUNT','Count of weapon-class enemy kills','STYLE'],
    ['combat.weapon.killshare.'+name, name+' kill share','PERCENT','100 × kills attributed to this weapon class / all established enemy kills','STYLE'],
  ] satisfies Metric[])));
add('weapon-kills', 'B', 'weapon', 'NORMALIZED_EVENTS', hpScope, hurts,
  weaponClasses.map(name => ['combat.weapon.hp.'+name,name+' damage','HP','Verified HP damage by class','STYLE']));
add('active-weapon', 'B', 'weapon', 'REPLAY', 'Matching adjacent alive samples with the same known active weapon class; gaps and switches excluded', ['ACTIVE_WEAPON_SAMPLE'], weaponClasses.flatMap(name => ([
  ['weapon.active.share.'+name,name+' active share','PERCENT','100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds','STYLE'],
  ['weapon.active.rounds.'+name,name+' active rounds','COUNT','Unique rounds with a verified active sample','STYLE'],
] satisfies Metric[])));
add('freeze-weapon', 'B', 'weapon', 'H3_SEED', gearScope, gear,
  weaponClasses.map(name => ['weapon.freeze.share.'+name,name+' at freeze end','PERCENT','100 × inventories with this class established / all available freeze inventories','STYLE']));
add('opening-duel', 'B', 'opening', 'NORMALIZED_EVENTS', deathScope, deaths, [
  ['open.duel.participation','Opening duel participation','PERCENT','100 × rounds with involvement in the first established enemy kill / all played rounds','STYLE'],
  ['open.duel.winrate','Opening duel success','PERCENT','100 × opening kills / opening duels'],
]);
add('opening-contact', 'B', 'opening', 'NORMALIZED_EVENTS', 'Established first hostile firearm hit and a known freeze boundary for latency', hurts, [
  ['open.contact.participation','Opening contact participation','PERCENT','100 × rounds involved in the first established enemy bullet hit / all played rounds','STYLE'],
  ['open.contact.latency','First contact latency','SECONDS','Median (verified contact tick − freeze end) / tick rate','STYLE'],
]);
add('trade-canonical', 'B', 'trade', 'H3_TIMELINE', 'Matching canonical enemy deaths with established chronology', deaths, [
  ['trade.kills.canonical','Canonical trades','COUNT','One-to-one canonical revenge kills'],
  ['death.traded.rate.canonical','Traded death rate','PERCENT','100 × matched original deaths / all established deaths to an enemy','STYLE'],
  ['trade.delay.canonical','Trade delay','SECONDS','Median delay among matched revenge kills','LOWER'],
  ['trade.fast.canonical','Fast canonical trades','COUNT','Count verified canonical revenge within one second'],
]);
add('trade-proximity', 'B', 'trade', 'REPLAY', metre, [...deaths,'POSITION_SAMPLE'], [
  ['trade.response.coverage.observed','Nearby trade response share','PERCENT','100 × confirmed revenge / observed nearby response windows','STYLE'],
], later);
add('clutch-canonical', 'B', 'clutch', 'H3_TIMELINE', roundScope, deaths,
  [1,2,3,4,5].flatMap(n => ([
    ['clutch.opportunities.1v'+n,'1v'+n+' opportunities','COUNT','Distinct verified clutch opportunities at entry','STYLE'],
    ['clutch.conversion.1v'+n,'1v'+n+' win rate','PERCENT','100 × established wins / all established clutch opportunities'],
    ['clutch.progress.1v'+n,'1v'+n+' enemy eliminations','COUNT','Confirmed player kills after entry within the opportunity'],
  ] satisfies Metric[])));
add('round-transitions', 'B', 'context', 'H3_TIMELINE', roundScope, deaths, [
  ['round.recovery.parity','Restored parity','COUNT','Confirmed own transition from negative difference to zero'],
  ['round.lead.create','Lead creation','COUNT','Confirmed own transitions creating a numerical lead'],
  ...['ahead','equal','behind'].map((name): Metric => ['round.kills.'+name,'Kills '+name,'COUNT','Player enemy kills with matching exact pre-event state','STYLE']),
]);
add('survival', 'B', 'participation', 'H3_TIMELINE', roundScope, deaths, [
  ['survival.verified','Verified survival','PERCENT','100 × alive at verified terminal / rounds with exact terminal survival','STYLE'],
  ['survival.late.exposure','Late-round exposure','PERCENT','Verified alive at first 2v2-or-fewer state / verified milestone observations','STYLE'],
  ['kast.canonical','KAST (canonical trades)','PERCENT','100 × positive K/A/S/T rounds / valid rounds played'],
]);
add('survival', 'B', 'participation', 'NORMALIZED_EVENTS', 'Known freeze and death tick of a confirmed victim', deaths, [
  ['death.time.median','Median time until death','SECONDS','Median seconds from freeze end to confirmed death','STYLE'],
]);
for (const phase of ['postplant','late'] as const) {
  add('phase-output', 'B', 'context', 'H3_TIMELINE', roundScope, [...objectives,...deaths,...hurts], [
    ['phase.kill.rate.'+phase,phase+' kills per minute','PER_MINUTE','60 × kills in phase / verified alive seconds in phase'],
    ['phase.damage.rate.'+phase,phase+' damage per minute','HP_PER_MINUTE','60 × verified phased damage / verified alive seconds in phase'],
  ]);
}
add('objective-context', 'B', 'objective', 'H3_TIMELINE', roundScope, objectives, [
  ['objective.attempt.completion','Objective attempt completion','PERCENT','100 × uniquely paired completions / verified starts'],
]);
add('objective-context', 'B', 'objective', 'H3_TIMELINE', roundScope, objectives, [
  ['postplant.conversion.verified','Post-plant win rate','PERCENT','100 × established T round wins / all established alive-at-plant opportunities on T','STYLE'],
], { sides: ['T'] });
add('objective-context', 'B', 'objective', 'REPLAY', metre, objectives, [
  ['retake.conversion.observed','Observed retake success','PERCENT','100 × CT wins / verified postplant entry opportunities','STYLE'],
], { ...later, sides: ['CT'] });
for (const type of utility) {
  add('utility-pattern', 'B', 'utility-use', 'NORMALIZED_EVENTS', capture, utilityEvents, [
    ['utility.use.rate.'+type,type+' uses per round','PER_ROUND','Established uses of this type / all played rounds','STYLE'],
    ['utility.type.share.'+type,type+' use share','PERCENT','100 × type uses / eligible uses of all types','STYLE'],
    ['utility.opening.use.'+type,type+' before first contact','PERCENT','100 × verified pre-contact uses / eligible uses with an opening anchor','STYLE'],
  ]);
}
add('flash-effect', 'B', 'flash', 'NORMALIZED_EVENTS', flashScope, blinds, [
  ['utility.flash.enemy.union.seconds','Non-overlapping enemy blind time','SECONDS','Per actor/target/round union of known blind intervals clipped to LIVE'],
  ['utility.flash.self.seconds','Self-blind duration','SECONDS','Sum of recorded self blind intervals','STYLE'],
]);
add('flash-effect', 'B', 'flash', 'H3_TIMELINE', 'Exact actor-target linkage in verified blindness interval', [...blinds,...hurts,...deaths], [
  ['utility.flash.assisted.window','Allied actions in blind windows','COUNT','Deduplicated follow-up actions in proven blind window'],
], later);
for (const type of ['he','fire','flash'] as const) add('exact-utility', 'B', 'utility-damage', 'H3_TIMELINE', 'Exact entity linkage and measured uses', utilityEvents, [
  ['utility.effect.linked.rate.'+type,type+' linked effect rate','PERCENT','100 × uses linked by entity to an effect / all established uses of this type'],
  ['utility.impact.peruse.'+type,type+' impact per use',type === 'flash' ? 'SECONDS_PER_USE' : 'HP_PER_USE','Established linked effect sum / all established uses of this type'],
], type === 'flash' ? {} : later);
add('economy-freeze', 'B', 'economy', 'H3_SEED', gearScope, gear, [['economy.freeze.mean','Mean freeze equipment value','USD','Sum of unique known equipment values / known observations','STYLE']]);
const buyTypes = ['pistol','eco','force','full'];
add('economy-freeze', 'B', 'economy', 'H3_SEED', 'Versioned equipment bands beyond pistol and full comparable team observations', gear,
  buyTypes.map(name => ['economy.exposure.class.'+name,name+' exposure','PERCENT','100 × matching economic class / eligible freeze rounds','STYLE']), later);
add('economy-comparison', 'B', 'economy', 'H3_SEED', 'Bound concurrent complete team equipment observations', gear, [
  ['economy.value.gap','Equipment advantage','USD','Median own team minus opposing team equipment value','STYLE'],
  ['economy.lowergear.kills','Kills with equipment disadvantage','COUNT','Verified kills during confirmed lower-geared rounds'],
]);
add('economy-comparison', 'B', 'economy', 'H3_SEED', gearScope, gear,
  buyTypes.map(name => ['economy.damage.bycontext.'+name,'ADR in '+name+' rounds','HP_PER_ROUND','Verified contextual damage / matched observed rounds']), later);
add('economy-properties', 'B', 'economy', 'H3_SEED', gearScope, gear, [
  ...['armor','helmet','kit'].map((name): Metric => ['economy.loadout.'+name+'.share',name+' equipment share','PERCENT','100 × observed possession / known observations','STYLE']),
  ['economy.spend.mean','Mean round spend','USD','Sum of verified round-end spend / known end observations','STYLE'],
  ['economy.balance.mean','Mean freeze balance','USD','Sum of verified freeze balances / known freeze observations','STYLE'],
]);
add('economy-carryover', 'B', 'economy', 'H3_SEED', 'Stable entity handle and known adjacent end and freeze ticks', gear, [
  ['economy.weapon.carryover.observed','Observed active weapon carryover','PERCENT','100 × verified same active weapon handle at adjacent boundaries / observed pairs of alive players with valid handles','STYLE'],
]);
add('movement', 'B', 'position', 'REPLAY', metre, ['POSITION_SAMPLE'], [
  ['movement.distance.sampled','Sampled distance','SOURCE_UNITS','Polyline distance across adjacent verified snapshots','STYLE'],
  ['movement.speed.sampled','Sampled movement speed','SOURCE_UNITS_PER_SECOND','Sampled distance / observed interval','STYLE'],
  ['position.team.spacing','Team spacing','SOURCE_UNITS','Median nearest live teammate distance','STYLE'],
]);
const zoned = { implemented: true, radar: false, role: true };
const tOnly = { ...zoned, sides: ['T'] } satisfies Options;
const ctOnly = { ...zoned, sides: ['CT'] } satisfies Options;
add('zones', 'B', 'position', 'REPLAY', 'Versioned spatial zones and verified altitude matching', ['POSITION_SAMPLE'], [
  ['position.site.dwell','Site presence','PERCENT','100 × verified time in zone / observed alive time','STYLE'],
  ['position.site.arrival.rank','Site arrival rank','RATIO','Observed rank among comparable entries','STYLE'],
  ['position.rotation.observed','Observed rotations','COUNT','Verified transitions between versioned zones','STYLE'],
  ['position.split.share','Separated route share','PERCENT','100 × separated exposure / verified team co-observation','STYLE'],
  ['position.late.rejoin','Late rejoin','COUNT','Verified late rejoin events','STYLE'],
], zoned);
add('timing', 'B', 'position', 'NORMALIZED_EVENTS', 'Ally contact with prompt utility', ['PLAYER_HURT'], [
  ['timing.first.support','First support timing','SECONDS','Median time from contact to confirmed supporting action','STYLE'],
], zoned);
add('timing', 'B', 'position', 'REPLAY', 'Verified chronological and positional anchors', ['POSITION_SAMPLE'], [
  ['timing.first.rotation','First rotation timing','SECONDS','Median time from trigger to confirmed rotation','STYLE'],
], zoned);
add('timing', 'B', 'position', 'REPLAY', metre, ['POSITION_SAMPLE'], [
  ['timing.distance.to.objective','Distance to objective','SOURCE_UNITS','Distance between verified player and objective positions','STYLE'],
], later);
// Classifier inputs stay outside the display catalogue.
add('timing', 'B', 'position', 'NORMALIZED_EVENTS', 'Distinct played rounds with ordered LIVE anchors',
  ['POSITION_SAMPLE','WEAPON_FIRE','PLAYER_HURT','PLAYER_DEATH','BOMB_PICKUP','BOMB_DROPPED','BOMB_BEGIN_PLANT','BOMB_PLANTED'], [
    ['role.entry','First contact with follow-up','COUNT','T first bullet contact followed by another teammate engaging the same enemy or a spatially linked successor within five seconds','STYLE'],
    ['role.second','Second contact','COUNT','T next distinct teammate engaging the opening opponent or a spatially linked successor within five seconds','STYLE'],
    ['role.carrier','C4 transport','COUNT','Player picked up C4 before attempting a plant without an intervening drop','STYLE'],
    ['role.plant.attempt','Plant attempts','COUNT','T rounds with a recorded attempt or completed plant','STYLE'],
  ], tOnly);
add('timing', 'B', 'position', 'NORMALIZED_EVENTS', 'Distinct played rounds with ordered LIVE anchors',
  ['WEAPON_FIRE','PLAYER_HURT','PLAYER_BLIND','FLASH_DETONATE','SMOKE_DETONATE','HE_DETONATE','INFERNO_START'], [
    ['role.support','Coordinated utility','COUNT','Linked cover flash or distinct utility before and after a teammate contact','STYLE'],
    ['role.flash.cover','Flash cover','COUNT','An enemy blinded by the player is in contact with a teammate during the blind','STYLE'],
    ['role.shots.awp','AWP use','COUNT','Played rounds firing an AWP','STYLE'],
    ['role.shots.rifle','Rifle use','COUNT','Played rounds firing a rifle','STYLE'],
    ['role.fire.follow','Follow-up fire','COUNT','Player fires within five seconds of an ally opening and by the linked follow-up contact','STYLE'],
  ], zoned);
add('zones', 'B', 'position', 'REPLAY', metre, ['POSITION_SAMPLE','BOMB_PLANTED','PLAYER_HURT','PLAYER_DEATH'], [
  ['role.hold','Repeated site hold','COUNT','CT rounds holding the same observed plant neighbourhood for a majority of pre-plant exposure','STYLE'],
  ['role.rotation.response','Response rotation','COUNT','CT rounds completing a site change after contact, an allied loss or plant','STYLE'],
], ctOnly);
add('zones', 'B', 'position', 'REPLAY', metre, ['POSITION_SAMPLE'], [
  ['role.detached','Sustained separation','COUNT','T rounds with sustained separation from a clustered group before the plant','STYLE'],
], tOnly);
add('zones', 'B', 'position', 'REPLAY', metre, ['POSITION_SAMPLE'], [
  ['role.postplant.move','Post-plant movement','SOURCE_UNITS','Distance across observed adjacent samples after a plant','STYLE'],
  ['role.contact.move','Post-contact movement','SOURCE_UNITS','Distance across observed adjacent samples after first firearm contact','STYLE'],
], zoned);
add('scopes', 'B', 'coverage', 'NORMALIZED_EVENTS', 'Verified roster side, scenario, and round result binding', [], [
  ['side.rounds','Rounds on selected side','COUNT','Scoped valid team rounds','STYLE'],
  ['phase.postplant.rounds','Post-plant opportunities','COUNT','Rounds with one verified plant while participant was alive','STYLE'],
  ['round.result.wins','Confirmed round wins','COUNT','Verified participating rounds won by the roster team','STYLE'],
  ['round.result.losses','Confirmed round losses','COUNT','Verified participating rounds lost by the roster team','STYLE'],
], { radar: false, role: false });

add('shots', 'C', 'weapon', 'NEW_SOURCE', 'Bound projectile, shot and hit events', ['WEAPON_FIRE'], [
  ['weapon.shots','Weapon shots','COUNT','Observed fired projectiles'],
  ['weapon.bullet.accuracy','Bullet accuracy','PERCENT','100 × projectiles with verified enemy hits / tracked projectiles'],
]);
add('aim', 'C', 'aim', 'NEW_SOURCE', 'Synced high frequency aim and verified visibility', ['AIM_SAMPLE','VISIBILITY'], [
  ['aim.first.reaction.ms','Reaction time','MILLISECONDS','Measured response latency from first visibility','STYLE'],
  ['aim.tracking.error','Tracking error','DEGREES','Angular error in verified visibility windows','STYLE'],
]);
add('visibility-smoke', 'C', 'position', 'NEW_SOURCE', 'Verified geometry, occupancy, and smoke states', ['VISIBILITY'], [
  ['contact.vision.time','Visible contact time','SECONDS','Total verified visual contact','STYLE'],
  ['utility.smoke.block.seconds','Smoke blocking time','SECONDS','Time verified sightlines are obstructed'],
  ['utility.smoke.disruption','Smoke disruption','PERCENT','Blocked exposure / relevant measured exposure'],
]);
add('throw-linkage', 'C', 'utility-use', 'NEW_SOURCE', 'Bound owner, throw, entity and effect chain', ['GRENADE_THROW'], [
  ['utility.throw.attempts','Grenade throws','PER_ROUND','Observed throws / verified rounds','STYLE'],
  ['utility.perthrow.success','Grenade effectiveness','PERCENT','100 × verified productive throws / confirmed eligible throws'],
  ['utility.lineup.repeat','Repeated lineups','COUNT','Verified repeated release and trajectory patterns','STYLE'],
]);
add('visibility-opportunities', 'C', 'position', 'NEW_SOURCE', 'Proven line of sight / map topology', ['VISIBILITY'], [
  ['trade.visibility.opportunity','Visible trade opportunities','COUNT','Verified actionable sightline windows','STYLE'],
  ['site.first.open.path','First open site route','COUNT','Confirmed open routes associated with a first entry','STYLE'],
]);
add('economy-transactions', 'C', 'economy', 'NEW_SOURCE', 'Bound item entity, ordered transactions and cost provenance', ['ITEM_PURCHASE','ITEM_DROP','ITEM_PICKUP'], [
  ['economy.purchase.events','Purchases','COUNT','Confirmed purchases','STYLE'],
  ['economy.donor.transfer','Equipment transfers','COUNT','Confirmed donor-to-recipient transfers','STYLE'],
  ['economy.money.saved','Money saved','USD','Proven saved expenditure under verified counterfactual','STYLE'],
]);
add('unobserved-tactics', 'C', 'position', 'NEW_SOURCE', 'Requires independent observation or causal experimental design', [], [
  ['position.visibility.quality','Positioning quality','POINTS','No verified estimator','STYLE'],
  ['tactics.communication','Communication','COUNT','No verified estimator','STYLE'],
  ['tactics.intent','Intent','COUNT','No verified estimator','STYLE'],
  ['tactics.causalImpact','Causal impact','POINTS','No verified estimator','STYLE'],
], { radar: false, role: false });

export const playerStyleRegistry: readonly MetricDefinition[] = Object.freeze(registry);

const firearms: Record<WeaponClass, readonly string[]> = {
  awp: ['awp'], ssg08: ['ssg08','scout'], 'auto-sniper': ['scar20','g3sg1'],
  rifle: ['ak47','m4a1','m4a1silencer','m4a1s','m4a4','aug','famas','galilar','sg556','sg553'],
  pistol: ['glock','glock18','usp','usps','uspsilencer','hkp2000','p2000','p250','elite','tec9','fiveseven','cz75a','cz75auto','deagle','revolver'],
  smg: ['mac10','mp9','mp7','mp5sd','ump45','p90','bizon'],
  shotgun: ['nova','xm1014','mag7','sawedoff'],
  'machine-gun': ['m249','negev'], knife: ['bayonet','tknife'], grenade: ['hegrenade','inferno','molotov','incgrenade','flashbang','smokegrenade','decoy'], taser: ['taser','zeusx27'],
};
const classes = new Map(Object.entries(firearms).flatMap(([name, aliases]) => aliases.map(alias => [alias, name as WeaponClass] as const)));

export function styleWeaponClass(weapon: unknown): WeaponClass | null {
  if (typeof weapon !== 'string') return null;
  const normalized = weapon.toLowerCase().replace(/^weapon_/u, '').replaceAll('_', '').replaceAll('-', '').replaceAll(' ', '');
  return normalized.startsWith('knife') ? 'knife' : classes.get(normalized) ?? null;
}
