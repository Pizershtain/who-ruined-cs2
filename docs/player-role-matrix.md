# Player role measurement matrix

Snapshot of [the registry](../packages/scoring/src/player-style/registry.ts) for [player-roles@1](player-roles.md). Of the original 263 definitions, 221 were implemented, seven are activated here and 35 remain deferred. The 14 new observations bring the total to 277 definitions, 242 implemented. Implementation does not guarantee observation in any particular match.

M means MATCH. Side-restricted actions still require the appropriate side within MATCH. Flag is the registry's role eligibility gate. Only the explicitly named inputs in the last column participate. Context, excluded, deferred, other equipment, economy and performance rows have no direct vote. Flex uses the union of two qualifying tactical patterns subject to distinct rounds. The classifier never sums votes from derivative metrics. Radar preferences are applied separately after classification. H3_SEED refers to factual observations such as loadouts.

| Metric ID | Formula v | Source | Unit | Scope | State | Flag | Registry definition | Function or reason for omission |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `kills.m2` | 1 | M2 | COUNT | M T CT | existing | no | Stored enemy eliminations | Excluded · registry flag off |
| `deaths.m2` | 1 | M2 | COUNT | M T CT | existing | no | Stored attributed deaths | Excluded · registry flag off |
| `assists.m2` | 1 | M2 | COUNT | M T CT | existing | no | Stored attributed assists | Excluded · registry flag off |
| `kd.verified` | 1 | NORMALIZED_EVENTS | RATIO | M T CT | existing | yes | Verified kills / deaths | Performance · result of an action |
| `kda.m2` | 1 | M2 | RATIO | M T CT | existing | no | (M2 kills + assists) / deaths | Excluded · registry flag off |
| `damage.enemy.m2` | 1 | M2 | HP | M | existing | no | Stored M2 capped enemy health damage | Excluded · registry flag off |
| `damage.team.m2` | 1 | M2 | HP | M | existing | no | Stored M2 capped friendly health damage | Excluded · registry flag off |
| `damage.enemy.verified` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Sum of verified effective enemy HP damage | Performance · result of an action |
| `adr.verified` | 1 | NORMALIZED_EVENTS | HP_PER_ROUND | M T CT | existing | yes | Observed effective enemy HP damage / valid rounds played | Performance · result of an action |
| `adr.m2` | 1 | M2 | HP_PER_ROUND | M | existing | no | M2 enemy damage / M2 roundsPlayed | Excluded · registry flag off |
| `kast.verified` | 1 | MEASURED_STATS | PERCENT | M | existing | yes | 100 × positive K/A/S/T rounds / valid rounds played | Performance · result of an action |
| `kast.m2` | 1 | M2 | PERCENT | M | existing | no | 100 × M2 K/A/S/T rounds / M2 roundsPlayed | Excluded · registry flag off |
| `survival.m2` | 1 | M2 | COUNT | M | existing | no | M2 rounds without a live death | Excluded · registry flag off |
| `open.kills.m2` | 1 | M2 | COUNT | M T CT | existing | yes | First enemy death by M2 event order: attacker | Entry context · outcome or timing without follow-up |
| `open.deaths.m2` | 1 | M2 | COUNT | M T CT | existing | yes | First enemy death by M2 event order: victim | Entry context · outcome or timing without follow-up |
| `trade.kills.m2` | 1 | M2 | COUNT | M | existing | no | Stored M2 greedy revenge kills | Excluded · registry flag off |
| `trade.deaths.m2` | 1 | M2 | COUNT | M | existing | no | Stored M2 traded deaths | Excluded · registry flag off |
| `death.untraded.m2` | 1 | M2 | COUNT | M | existing | no | M2 deaths minus traded deaths | Excluded · registry flag off |
| `trade.participation.m2` | 1 | M2 | COUNT | M | existing | no | M2 revenge kills plus traded deaths | Excluded · registry flag off |
| `multikill.rounds.2.m2` | 2 | M2 | COUNT | M T CT | existing | yes | Rounds in the corresponding enemy-kill bucket | Performance · result of an action |
| `multikill.rounds.3.m2` | 2 | M2 | COUNT | M T CT | existing | yes | Rounds in the corresponding enemy-kill bucket | Performance · result of an action |
| `multikill.rounds.4.m2` | 2 | M2 | COUNT | M T CT | existing | yes | Rounds in the corresponding enemy-kill bucket | Performance · result of an action |
| `multikill.rounds.5plus.m2` | 2 | M2 | COUNT | M T CT | existing | yes | Rounds in the corresponding enemy-kill bucket | Performance · result of an action |
| `multikill.rate.fixed` | 1 | FIXED_RADAR | PER_10_ROUNDS | M | existing | yes | 10 × rounds with 2+ kills / verified rounds | Performance · result of an action |
| `clutch.wins.1v1.m2` | 1 | M2 | COUNT | M | existing | no | Stored M2 clutch wins for the bracket | Excluded · registry flag off |
| `clutch.wins.1v2.m2` | 1 | M2 | COUNT | M | existing | no | Stored M2 clutch wins for the bracket | Excluded · registry flag off |
| `clutch.wins.1v3.m2` | 1 | M2 | COUNT | M | existing | no | Stored M2 clutch wins for the bracket | Excluded · registry flag off |
| `clutch.wins.1v4.m2` | 1 | M2 | COUNT | M | existing | no | Stored M2 clutch wins for the bracket | Excluded · registry flag off |
| `clutch.wins.1v5.m2` | 1 | M2 | COUNT | M | existing | no | Stored M2 clutch wins for the bracket | Excluded · registry flag off |
| `clutch.points.fixed` | 1 | FIXED_RADAR | POINTS | M | existing | yes | Weighted M2 clutch wins from the fixed radar | Phase context · situation or outcome, no assignment |
| `clutch.wins.fixed` | 1 | FIXED_RADAR | PER_10_ROUNDS | M | existing | yes | 10 × fixed clutch wins / verified rounds | Phase context · situation or outcome, no assignment |
| `kill.context.lead.m2` | 1 | M2 | COUNT | M T CT | existing | yes | Kills with recorded friendly alive count > opposing count | Performance · result of an action |
| `kill.context.deficit.m2` | 1 | M2 | COUNT | M T CT | existing | yes | Kills with recorded friendly alive count < opposing count | Performance · result of an action |
| `teamkills.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Live attributable friendly deaths | Performance · result of an action |
| `suicides.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Live deaths with explicit suicide flag | Performance · result of an action |
| `utility.use.flash.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Recorded owned detonation or inferno start | Support context · lacks linked team sequence |
| `utility.use.he.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Recorded owned detonation or inferno start | Support context · lacks linked team sequence |
| `utility.use.fire.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Recorded owned detonation or inferno start | Support context · lacks linked team sequence |
| `utility.use.smoke.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Recorded owned detonation or inferno start | Support context · lacks linked team sequence |
| `utility.blind.count.enemy.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Attributed blind event count | Support context · lacks linked team sequence |
| `utility.blind.seconds.enemy.m2` | 1 | NORMALIZED_EVENTS | SECONDS | M T CT | existing | yes | Sum of recorded nonnegative blindDuration, with overlaps | Support context · lacks linked team sequence |
| `utility.blind.count.team.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Attributed blind event count | Support context · lacks linked team sequence |
| `utility.blind.seconds.team.m2` | 1 | NORMALIZED_EVENTS | SECONDS | M T CT | existing | yes | Sum of recorded nonnegative blindDuration, with overlaps | Support context · lacks linked team sequence |
| `utility.damage.he.enemy.m2` | 1 | M2 | HP | M | existing | no | Stored M2 utility HP by type and relation | Excluded · registry flag off |
| `utility.damage.he.team.m2` | 1 | M2 | HP | M | existing | no | Stored M2 utility HP by type and relation | Excluded · registry flag off |
| `utility.damage.fire.enemy.m2` | 1 | M2 | HP | M | existing | no | Stored M2 utility HP by type and relation | Excluded · registry flag off |
| `utility.damage.fire.team.m2` | 1 | M2 | HP | M | existing | no | Stored M2 utility HP by type and relation | Excluded · registry flag off |
| `utility.damage.he.enemy.verified` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified utility HP by type and relation | Support context · lacks linked team sequence |
| `utility.damage.he.team.verified` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified utility HP by type and relation | Support context · lacks linked team sequence |
| `utility.damage.fire.enemy.verified` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified utility HP by type and relation | Support context · lacks linked team sequence |
| `utility.damage.fire.team.verified` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified utility HP by type and relation | Support context · lacks linked team sequence |
| `assists.nonflash.fixed` | 1 | FIXED_RADAR | PER_10_ROUNDS | M | existing | yes | 10 × fixed non-flash assists / verified rounds | Support context · lacks linked team sequence |
| `assists.flash.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Confirmed recorded flash-assisted kill | Support context · lacks linked team sequence |
| `objective.bomb.plant.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T | existing | yes | Attributed LIVE bomb plant | Objective context · completion lacks possession history |
| `objective.bomb.defuse.m2` | 1 | NORMALIZED_EVENTS | COUNT | M CT | existing | yes | Attributed LIVE bomb defuse | Objective context · completion lacks possession history |
| `objective.bomb.explosion.m2` | 1 | NORMALIZED_EVENTS | COUNT | M T | existing | yes | Attributed LIVE bomb explosion | Objective context · completion lacks possession history |
| `objective.hostage.rescue.verified` | 1 | H3_SEED | COUNT | M CT | existing | yes | Confirmed captive rescues | Objective context · completion lacks possession history |
| `economy.freeze.total.m2` | 1 | M2 | USD | M | existing | no | Stored sum of observed values | Excluded · registry flag off |
| `economy.freeze.rounds.m2` | 1 | M2 | COUNT | M | existing | no | Stored count of unique observed rounds | Excluded · registry flag off |
| `rating.h3` | 1 | H3_RATING | POINTS | M | existing | no | Stored H3 score | Excluded · award, score or outcome |
| `rating.h3.family.combat` | 1 | H3_RATING | POINTS | M | existing | no | Stored final family attribution | Excluded · award, score or outcome |
| `rating.h3.family.support` | 1 | H3_RATING | POINTS | M | existing | no | Stored final family attribution | Excluded · award, score or outcome |
| `rating.h3.family.death_related` | 1 | H3_RATING | POINTS | M | existing | no | Stored final family attribution | Excluded · award, score or outcome |
| `rating.h3.family.direct_harm` | 1 | H3_RATING | POINTS | M | existing | no | Stored final family attribution | Excluded · award, score or outcome |
| `rating.h3.family.context` | 1 | H3_RATING | POINTS | M | existing | no | Stored final family attribution | Excluded · award, score or outcome |
| `rating.h3.family.objectives` | 1 | H3_RATING | POINTS | M | existing | no | Stored final family attribution | Excluded · award, score or outcome |
| `rating.h3.family.round_impact` | 1 | H3_RATING | POINTS | M | existing | no | Stored final family attribution | Excluded · award, score or outcome |
| `award.evp.flash-support` | 1 | EVP | POINTS | M | existing | no | Stored strength for a confirmed awarded specialization | Excluded · award, score or outcome |
| `award.evp.non-flash-assist-support` | 1 | EVP | POINTS | M | existing | no | Stored strength for a confirmed awarded specialization | Excluded · award, score or outcome |
| `award.evp.trade-specialist` | 1 | EVP | POINTS | M | existing | no | Stored strength for a confirmed awarded specialization | Excluded · award, score or outcome |
| `award.evp.clutch-specialist` | 1 | EVP | POINTS | M | existing | no | Stored strength for a confirmed awarded specialization | Excluded · award, score or outcome |
| `award.evp.multikill-specialist` | 1 | EVP | POINTS | M | existing | no | Stored strength for a confirmed awarded specialization | Excluded · award, score or outcome |
| `award.evp.entry-specialist` | 1 | EVP | POINTS | M | existing | no | Stored strength for a confirmed awarded specialization | Excluded · award, score or outcome |
| `award.evp.utility-damage-specialist` | 1 | EVP | POINTS | M | existing | no | Stored strength for a confirmed awarded specialization | Excluded · award, score or outcome |
| `award.evp.objective-specialist` | 1 | EVP | POINTS | M | existing | no | Stored strength for a confirmed awarded specialization | Excluded · award, score or outcome |
| `combat.kpr.verified` | 1 | NORMALIZED_EVENTS | PER_ROUND | M T CT | existing | yes | Established kills / all played rounds | Performance · result of an action |
| `combat.dpr.verified` | 1 | NORMALIZED_EVENTS | PER_ROUND | M T CT | existing | yes | Established deaths / all played rounds | Performance · result of an action |
| `combat.apr.verified` | 1 | NORMALIZED_EVENTS | PER_ROUND | M T CT | existing | yes | Established assists / all played rounds | Performance · result of an action |
| `combat.kpr.measured` | 1 | MEASURED_STATS | PER_ROUND | M | existing | yes | Published verified kills / published eligible rounds | Performance · result of an action |
| `combat.dpr.measured` | 1 | MEASURED_STATS | PER_ROUND | M | existing | yes | Published verified deaths / published eligible rounds | Performance · result of an action |
| `combat.apr.measured` | 1 | MEASURED_STATS | PER_ROUND | M | existing | yes | Published verified assists / published eligible rounds | Performance · result of an action |
| `trade.kills.m2.measured` | 1 | MEASURED_STATS | COUNT | M | existing | yes | M2 trade facts in published eligible rounds | Second Entry context · requires a death, misses failed trades |
| `utility.blind.count.enemy.measured` | 1 | MEASURED_STATS | COUNT | M | existing | yes | Enemy blind events in published eligible rounds | Support context · lacks linked team sequence |
| `combat.headshot.share` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × established headshot kills / all established enemy kills | Performance · result of an action |
| `combat.headshot.kills` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Enemy kills with explicit headshot flag | Performance · result of an action |
| `combat.weapon.kills.awp` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.awp` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.ssg08` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.ssg08` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.auto-sniper` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.auto-sniper` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.rifle` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.rifle` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.pistol` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.pistol` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.smg` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.smg` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.shotgun` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.shotgun` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.machine-gun` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.machine-gun` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.knife` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.knife` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.grenade` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.grenade` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.kills.taser` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | yes | Count of weapon-class enemy kills | Performance · result of an action |
| `combat.weapon.killshare.taser` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × kills attributed to this weapon class / all established enemy kills | Performance · result of an action |
| `combat.weapon.hp.awp` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.ssg08` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.auto-sniper` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.rifle` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.pistol` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.smg` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.shotgun` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.machine-gun` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.knife` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.grenade` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `combat.weapon.hp.taser` | 1 | NORMALIZED_EVENTS | HP | M T CT | existing | yes | Verified HP damage by class | Performance · result of an action |
| `weapon.active.share.awp` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | AWPer · time majority |
| `weapon.active.rounds.awp` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | AWPer · recurrence |
| `weapon.active.share.ssg08` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Other equipment · no defined specialisation |
| `weapon.active.rounds.ssg08` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Other equipment · no defined specialisation |
| `weapon.active.share.auto-sniper` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Other equipment · no defined specialisation |
| `weapon.active.rounds.auto-sniper` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Other equipment · no defined specialisation |
| `weapon.active.share.rifle` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Rifler · time majority |
| `weapon.active.rounds.rifle` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Rifler · recurrence |
| `weapon.active.share.pistol` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Other equipment · no defined specialisation |
| `weapon.active.rounds.pistol` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Other equipment · no defined specialisation |
| `weapon.active.share.smg` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Other equipment · no defined specialisation |
| `weapon.active.rounds.smg` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Other equipment · no defined specialisation |
| `weapon.active.share.shotgun` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Other equipment · no defined specialisation |
| `weapon.active.rounds.shotgun` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Other equipment · no defined specialisation |
| `weapon.active.share.machine-gun` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Other equipment · no defined specialisation |
| `weapon.active.rounds.machine-gun` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Other equipment · no defined specialisation |
| `weapon.active.share.knife` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Other equipment · no defined specialisation |
| `weapon.active.rounds.knife` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Other equipment · no defined specialisation |
| `weapon.active.share.grenade` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Other equipment · no defined specialisation |
| `weapon.active.rounds.grenade` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Other equipment · no defined specialisation |
| `weapon.active.share.taser` | 1 | REPLAY | PERCENT | M T CT | existing | yes | 100 × observed alive intervals for class / observed alive intervals with known stable weapon class, in seconds | Other equipment · no defined specialisation |
| `weapon.active.rounds.taser` | 1 | REPLAY | COUNT | M T CT | existing | yes | Unique rounds with a verified active sample | Other equipment · no defined specialisation |
| `weapon.freeze.share.awp` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | AWPer · alternative equipment corroboration |
| `weapon.freeze.share.ssg08` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Other equipment · no defined specialisation |
| `weapon.freeze.share.auto-sniper` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Other equipment · no defined specialisation |
| `weapon.freeze.share.rifle` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Rifler · alternative equipment corroboration |
| `weapon.freeze.share.pistol` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Other equipment · no defined specialisation |
| `weapon.freeze.share.smg` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Other equipment · no defined specialisation |
| `weapon.freeze.share.shotgun` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Other equipment · no defined specialisation |
| `weapon.freeze.share.machine-gun` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Other equipment · no defined specialisation |
| `weapon.freeze.share.knife` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Other equipment · no defined specialisation |
| `weapon.freeze.share.grenade` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Other equipment · no defined specialisation |
| `weapon.freeze.share.taser` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × inventories with this class established / all available freeze inventories | Other equipment · no defined specialisation |
| `open.duel.participation` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × rounds with involvement in the first established enemy kill / all played rounds | Entry context · outcome or timing without follow-up |
| `open.duel.winrate` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × opening kills / opening duels | Entry context · outcome or timing without follow-up |
| `open.contact.participation` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × rounds involved in the first established enemy bullet hit / all played rounds | Entry Fragger · opening participant |
| `open.contact.latency` | 2 | NORMALIZED_EVENTS | SECONDS | M T CT | existing | yes | Median (verified contact tick − freeze end) / tick rate | Entry context · outcome or timing without follow-up |
| `trade.kills.canonical` | 1 | H3_TIMELINE | COUNT | M T CT | existing | yes | One-to-one canonical revenge kills | Second Entry context · requires a death, misses failed trades |
| `death.traded.rate.canonical` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × matched original deaths / all established deaths to an enemy | Second Entry context · requires a death, misses failed trades |
| `trade.delay.canonical` | 1 | H3_TIMELINE | SECONDS | M T CT | existing | yes | Median delay among matched revenge kills | Second Entry context · requires a death, misses failed trades |
| `trade.fast.canonical` | 1 | H3_TIMELINE | COUNT | M T CT | existing | yes | Count verified canonical revenge within one second | Second Entry context · requires a death, misses failed trades |
| `trade.response.coverage.observed` | 1 | REPLAY | PERCENT | M T CT | future | yes | 100 × confirmed revenge / observed nearby response windows | Deferred · no implemented observation |
| `clutch.opportunities.1v1` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Distinct verified clutch opportunities at entry | Phase context · situation or outcome, no assignment |
| `clutch.conversion.1v1` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × established wins / all established clutch opportunities | Phase context · situation or outcome, no assignment |
| `clutch.progress.1v1` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Confirmed player kills after entry within the opportunity | Phase context · situation or outcome, no assignment |
| `clutch.opportunities.1v2` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Distinct verified clutch opportunities at entry | Phase context · situation or outcome, no assignment |
| `clutch.conversion.1v2` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × established wins / all established clutch opportunities | Phase context · situation or outcome, no assignment |
| `clutch.progress.1v2` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Confirmed player kills after entry within the opportunity | Phase context · situation or outcome, no assignment |
| `clutch.opportunities.1v3` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Distinct verified clutch opportunities at entry | Phase context · situation or outcome, no assignment |
| `clutch.conversion.1v3` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × established wins / all established clutch opportunities | Phase context · situation or outcome, no assignment |
| `clutch.progress.1v3` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Confirmed player kills after entry within the opportunity | Phase context · situation or outcome, no assignment |
| `clutch.opportunities.1v4` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Distinct verified clutch opportunities at entry | Phase context · situation or outcome, no assignment |
| `clutch.conversion.1v4` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × established wins / all established clutch opportunities | Phase context · situation or outcome, no assignment |
| `clutch.progress.1v4` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Confirmed player kills after entry within the opportunity | Phase context · situation or outcome, no assignment |
| `clutch.opportunities.1v5` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Distinct verified clutch opportunities at entry | Phase context · situation or outcome, no assignment |
| `clutch.conversion.1v5` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × established wins / all established clutch opportunities | Phase context · situation or outcome, no assignment |
| `clutch.progress.1v5` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Confirmed player kills after entry within the opportunity | Phase context · situation or outcome, no assignment |
| `round.recovery.parity` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Confirmed own transition from negative difference to zero | Performance · result of an action |
| `round.lead.create` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Confirmed own transitions creating a numerical lead | Performance · result of an action |
| `round.kills.ahead` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Player enemy kills with matching exact pre-event state | Performance · result of an action |
| `round.kills.equal` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Player enemy kills with matching exact pre-event state | Performance · result of an action |
| `round.kills.behind` | 2 | H3_TIMELINE | COUNT | M T CT | existing | yes | Player enemy kills with matching exact pre-event state | Performance · result of an action |
| `survival.verified` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × alive at verified terminal / rounds with exact terminal survival | Phase context · situation or outcome, no assignment |
| `survival.late.exposure` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | Verified alive at first 2v2-or-fewer state / verified milestone observations | Phase context · situation or outcome, no assignment |
| `kast.canonical` | 1 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × positive K/A/S/T rounds / valid rounds played | Performance · result of an action |
| `death.time.median` | 1 | NORMALIZED_EVENTS | SECONDS | M T CT | existing | yes | Median seconds from freeze end to confirmed death | Phase context · situation or outcome, no assignment |
| `phase.kill.rate.postplant` | 2 | H3_TIMELINE | PER_MINUTE | M T CT | existing | yes | 60 × kills in phase / verified alive seconds in phase | Phase context · situation or outcome, no assignment |
| `phase.damage.rate.postplant` | 2 | H3_TIMELINE | HP_PER_MINUTE | M T CT | existing | yes | 60 × verified phased damage / verified alive seconds in phase | Phase context · situation or outcome, no assignment |
| `phase.kill.rate.late` | 2 | H3_TIMELINE | PER_MINUTE | M T CT | existing | yes | 60 × kills in phase / verified alive seconds in phase | Phase context · situation or outcome, no assignment |
| `phase.damage.rate.late` | 2 | H3_TIMELINE | HP_PER_MINUTE | M T CT | existing | yes | 60 × verified phased damage / verified alive seconds in phase | Phase context · situation or outcome, no assignment |
| `objective.attempt.completion` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × uniquely paired completions / verified starts | Objective context · completion lacks possession history |
| `postplant.conversion.verified` | 2 | H3_TIMELINE | PERCENT | M T | existing | yes | 100 × established T round wins / all established alive-at-plant opportunities on T | Performance · result of an action |
| `retake.conversion.observed` | 1 | REPLAY | PERCENT | M CT | future | yes | 100 × CT wins / verified postplant entry opportunities | Deferred · no implemented observation |
| `utility.use.rate.flash` | 2 | NORMALIZED_EVENTS | PER_ROUND | M T CT | existing | yes | Established uses of this type / all played rounds | Support context · lacks linked team sequence |
| `utility.type.share.flash` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × type uses / eligible uses of all types | Support context · lacks linked team sequence |
| `utility.opening.use.flash` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × verified pre-contact uses / eligible uses with an opening anchor | Support context · lacks linked team sequence |
| `utility.use.rate.he` | 2 | NORMALIZED_EVENTS | PER_ROUND | M T CT | existing | yes | Established uses of this type / all played rounds | Support context · lacks linked team sequence |
| `utility.type.share.he` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × type uses / eligible uses of all types | Support context · lacks linked team sequence |
| `utility.opening.use.he` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × verified pre-contact uses / eligible uses with an opening anchor | Support context · lacks linked team sequence |
| `utility.use.rate.fire` | 2 | NORMALIZED_EVENTS | PER_ROUND | M T CT | existing | yes | Established uses of this type / all played rounds | Support context · lacks linked team sequence |
| `utility.type.share.fire` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × type uses / eligible uses of all types | Support context · lacks linked team sequence |
| `utility.opening.use.fire` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × verified pre-contact uses / eligible uses with an opening anchor | Support context · lacks linked team sequence |
| `utility.use.rate.smoke` | 2 | NORMALIZED_EVENTS | PER_ROUND | M T CT | existing | yes | Established uses of this type / all played rounds | Support context · lacks linked team sequence |
| `utility.type.share.smoke` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × type uses / eligible uses of all types | Support context · lacks linked team sequence |
| `utility.opening.use.smoke` | 2 | NORMALIZED_EVENTS | PERCENT | M T CT | existing | yes | 100 × verified pre-contact uses / eligible uses with an opening anchor | Support context · lacks linked team sequence |
| `utility.flash.enemy.union.seconds` | 1 | NORMALIZED_EVENTS | SECONDS | M T CT | existing | yes | Per actor/target/round union of known blind intervals clipped to LIVE | Support context · lacks linked team sequence |
| `utility.flash.self.seconds` | 1 | NORMALIZED_EVENTS | SECONDS | M T CT | existing | yes | Sum of recorded self blind intervals | Support context · lacks linked team sequence |
| `utility.flash.assisted.window` | 1 | H3_TIMELINE | COUNT | M T CT | future | yes | Deduplicated follow-up actions in proven blind window | Deferred · no implemented observation |
| `utility.effect.linked.rate.he` | 1 | H3_TIMELINE | PERCENT | M T CT | future | yes | 100 × uses linked by entity to an effect / all established uses of this type | Deferred · no implemented observation |
| `utility.impact.peruse.he` | 1 | H3_TIMELINE | HP_PER_USE | M T CT | future | yes | Established linked effect sum / all established uses of this type | Deferred · no implemented observation |
| `utility.effect.linked.rate.fire` | 1 | H3_TIMELINE | PERCENT | M T CT | future | yes | 100 × uses linked by entity to an effect / all established uses of this type | Deferred · no implemented observation |
| `utility.impact.peruse.fire` | 1 | H3_TIMELINE | HP_PER_USE | M T CT | future | yes | Established linked effect sum / all established uses of this type | Deferred · no implemented observation |
| `utility.effect.linked.rate.flash` | 2 | H3_TIMELINE | PERCENT | M T CT | existing | yes | 100 × uses linked by entity to an effect / all established uses of this type | Support context · lacks linked team sequence |
| `utility.impact.peruse.flash` | 2 | H3_TIMELINE | SECONDS_PER_USE | M T CT | existing | yes | Established linked effect sum / all established uses of this type | Support context · lacks linked team sequence |
| `economy.freeze.mean` | 1 | H3_SEED | USD | M T CT | existing | yes | Sum of unique known equipment values / known observations | Economy · equipment opportunity only |
| `economy.exposure.class.pistol` | 1 | H3_SEED | PERCENT | M T CT | future | yes | 100 × matching economic class / eligible freeze rounds | Deferred · no implemented observation |
| `economy.exposure.class.eco` | 1 | H3_SEED | PERCENT | M T CT | future | yes | 100 × matching economic class / eligible freeze rounds | Deferred · no implemented observation |
| `economy.exposure.class.force` | 1 | H3_SEED | PERCENT | M T CT | future | yes | 100 × matching economic class / eligible freeze rounds | Deferred · no implemented observation |
| `economy.exposure.class.full` | 1 | H3_SEED | PERCENT | M T CT | future | yes | 100 × matching economic class / eligible freeze rounds | Deferred · no implemented observation |
| `economy.value.gap` | 1 | H3_SEED | USD | M T CT | existing | yes | Median own team minus opposing team equipment value | Economy · equipment opportunity only |
| `economy.lowergear.kills` | 1 | H3_SEED | COUNT | M T CT | existing | yes | Verified kills during confirmed lower-geared rounds | Economy · equipment opportunity only |
| `economy.damage.bycontext.pistol` | 1 | H3_SEED | HP_PER_ROUND | M T CT | future | yes | Verified contextual damage / matched observed rounds | Deferred · no implemented observation |
| `economy.damage.bycontext.eco` | 1 | H3_SEED | HP_PER_ROUND | M T CT | future | yes | Verified contextual damage / matched observed rounds | Deferred · no implemented observation |
| `economy.damage.bycontext.force` | 1 | H3_SEED | HP_PER_ROUND | M T CT | future | yes | Verified contextual damage / matched observed rounds | Deferred · no implemented observation |
| `economy.damage.bycontext.full` | 1 | H3_SEED | HP_PER_ROUND | M T CT | future | yes | Verified contextual damage / matched observed rounds | Deferred · no implemented observation |
| `economy.loadout.armor.share` | 1 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × observed possession / known observations | Economy · equipment opportunity only |
| `economy.loadout.helmet.share` | 1 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × observed possession / known observations | Economy · equipment opportunity only |
| `economy.loadout.kit.share` | 1 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × observed possession / known observations | Economy · equipment opportunity only |
| `economy.spend.mean` | 1 | H3_SEED | USD | M T CT | existing | yes | Sum of verified round-end spend / known end observations | Economy · equipment opportunity only |
| `economy.balance.mean` | 1 | H3_SEED | USD | M T CT | existing | yes | Sum of verified freeze balances / known freeze observations | Economy · equipment opportunity only |
| `economy.weapon.carryover.observed` | 2 | H3_SEED | PERCENT | M T CT | existing | yes | 100 × verified same active weapon handle at adjacent boundaries / observed pairs of alive players with valid handles | Economy · equipment opportunity only |
| `movement.distance.sampled` | 1 | REPLAY | SOURCE_UNITS | M T CT | existing | yes | Polyline distance across adjacent verified snapshots | Route context · no sustained team or site sequence |
| `movement.speed.sampled` | 1 | REPLAY | SOURCE_UNITS_PER_SECOND | M T CT | existing | yes | Sampled distance / observed interval | Route context · no sustained team or site sequence |
| `position.team.spacing` | 1 | REPLAY | SOURCE_UNITS | M T CT | existing | yes | Median nearest live teammate distance | Route context · no sustained team or site sequence |
| `position.site.dwell` | 1 | REPLAY | PERCENT | M T CT | activated | yes | 100 × verified time in zone / observed alive time | Anchor · same-zone time |
| `position.site.arrival.rank` | 1 | REPLAY | RATIO | M T CT | activated | yes | Observed rank among comparable entries | Anchor / Entry context · order alone gives no contact or hold |
| `position.rotation.observed` | 1 | REPLAY | COUNT | M T CT | activated | yes | Verified transitions between versioned zones | Rotator · zone transition |
| `position.split.share` | 1 | REPLAY | PERCENT | M T CT | activated | yes | 100 × separated exposure / verified team co-observation | Lurker context · time alone gives no rejoin |
| `position.late.rejoin` | 1 | REPLAY | COUNT | M T CT | activated | yes | Verified late rejoin events | Lurker · return after contact |
| `timing.first.support` | 1 | NORMALIZED_EVENTS | SECONDS | M T CT | activated | yes | Median time from contact to confirmed supporting action | Support · utility sequence timing |
| `timing.first.rotation` | 1 | REPLAY | SECONDS | M T CT | activated | yes | Median time from trigger to confirmed rotation | Rotator context · latency duplicates the transition |
| `timing.distance.to.objective` | 1 | REPLAY | SOURCE_UNITS | M T CT | future | yes | Distance between verified player and objective positions | Deferred · no implemented observation |
| `role.entry` | 2 | NORMALIZED_EVENTS | COUNT | M T | new | yes | T first bullet contact followed by another teammate engaging the same enemy or a spatially linked successor within five seconds | Entry Fragger · first + follow-up |
| `role.second` | 2 | NORMALIZED_EVENTS | COUNT | M T | new | yes | T next distinct teammate engaging the opening opponent or a spatially linked successor within five seconds | Second Entry · next teammate |
| `role.carrier` | 1 | NORMALIZED_EVENTS | COUNT | M T | new | yes | Player picked up C4 before attempting a plant without an intervening drop | Bomb Carrier · pickup chain |
| `role.plant.attempt` | 1 | NORMALIZED_EVENTS | COUNT | M T | new | yes | T rounds with a recorded attempt or completed plant | Bomb Carrier · attempt |
| `role.support` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | new | yes | Linked cover flash or distinct utility before and after a teammate contact | Support · linked teammate contact |
| `role.flash.cover` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | new | yes | An enemy blinded by the player is in contact with a teammate during the blind | Support · blind overlap |
| `role.shots.awp` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | new | yes | Played rounds firing an AWP | AWPer · own fire |
| `role.shots.rifle` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | new | yes | Played rounds firing a rifle | Rifler · own fire |
| `role.fire.follow` | 2 | NORMALIZED_EVENTS | COUNT | M T CT | new | yes | Player fires within five seconds of an ally opening and by the linked follow-up contact | Second Entry · own firearm action |
| `role.hold` | 1 | REPLAY | COUNT | M CT | new | yes | CT rounds holding the same observed plant neighbourhood for a majority of pre-plant exposure | Anchor · recurring hold |
| `role.rotation.response` | 1 | REPLAY | COUNT | M CT | new | yes | CT rounds completing a site change after contact, an allied loss or plant | Rotator · triggered change |
| `role.detached` | 1 | REPLAY | COUNT | M T | new | yes | T rounds with sustained separation from a clustered group before the plant | Lurker · sustained isolation |
| `role.postplant.move` | 1 | REPLAY | SOURCE_UNITS | M T CT | new | yes | Distance across observed adjacent samples after a plant | Retake context · distance lacks destination |
| `role.contact.move` | 1 | REPLAY | SOURCE_UNITS | M T CT | new | yes | Distance across observed adjacent samples after first firearm contact | Entry / Rotator context · distance lacks direction |
| `side.rounds` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | no | Scoped valid team rounds | Excluded · registry flag off |
| `phase.postplant.rounds` | 2 | NORMALIZED_EVENTS | COUNT | M T CT | existing | no | Rounds with one verified plant while participant was alive | Excluded · registry flag off |
| `round.result.wins` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | no | Verified participating rounds won by the roster team | Excluded · award, score or outcome |
| `round.result.losses` | 1 | NORMALIZED_EVENTS | COUNT | M T CT | existing | no | Verified participating rounds lost by the roster team | Excluded · award, score or outcome |
| `weapon.shots` | 1 | NEW_SOURCE | COUNT | M T CT | future | no | Observed fired projectiles | Deferred · no implemented observation |
| `weapon.bullet.accuracy` | 1 | NEW_SOURCE | PERCENT | M T CT | future | no | 100 × projectiles with verified enemy hits / tracked projectiles | Deferred · no implemented observation |
| `aim.first.reaction.ms` | 1 | NEW_SOURCE | MILLISECONDS | M T CT | future | no | Measured response latency from first visibility | Deferred · no implemented observation |
| `aim.tracking.error` | 1 | NEW_SOURCE | DEGREES | M T CT | future | no | Angular error in verified visibility windows | Deferred · no implemented observation |
| `contact.vision.time` | 1 | NEW_SOURCE | SECONDS | M T CT | future | no | Total verified visual contact | Deferred · no implemented observation |
| `utility.smoke.block.seconds` | 1 | NEW_SOURCE | SECONDS | M T CT | future | no | Time verified sightlines are obstructed | Deferred · no implemented observation |
| `utility.smoke.disruption` | 1 | NEW_SOURCE | PERCENT | M T CT | future | no | Blocked exposure / relevant measured exposure | Deferred · no implemented observation |
| `utility.throw.attempts` | 1 | NEW_SOURCE | PER_ROUND | M T CT | future | no | Observed throws / verified rounds | Deferred · no implemented observation |
| `utility.perthrow.success` | 1 | NEW_SOURCE | PERCENT | M T CT | future | no | 100 × verified productive throws / confirmed eligible throws | Deferred · no implemented observation |
| `utility.lineup.repeat` | 1 | NEW_SOURCE | COUNT | M T CT | future | no | Verified repeated release and trajectory patterns | Deferred · no implemented observation |
| `trade.visibility.opportunity` | 1 | NEW_SOURCE | COUNT | M T CT | future | no | Verified actionable sightline windows | Deferred · no implemented observation |
| `site.first.open.path` | 1 | NEW_SOURCE | COUNT | M T CT | future | no | Confirmed open routes associated with a first entry | Deferred · no implemented observation |
| `economy.purchase.events` | 1 | NEW_SOURCE | COUNT | M T CT | future | no | Confirmed purchases | Deferred · no implemented observation |
| `economy.donor.transfer` | 1 | NEW_SOURCE | COUNT | M T CT | future | no | Confirmed donor-to-recipient transfers | Deferred · no implemented observation |
| `economy.money.saved` | 1 | NEW_SOURCE | USD | M T CT | future | no | Proven saved expenditure under verified counterfactual | Deferred · no implemented observation |
| `position.visibility.quality` | 1 | NEW_SOURCE | POINTS | M T CT | future | no | No verified estimator | Deferred · no implemented observation |
| `tactics.communication` | 1 | NEW_SOURCE | COUNT | M T CT | future | no | No verified estimator | Deferred · no implemented observation |
| `tactics.intent` | 1 | NEW_SOURCE | COUNT | M T CT | future | no | No verified estimator | Deferred · no implemented observation |
| `tactics.causalImpact` | 1 | NEW_SOURCE | POINTS | M T CT | future | no | No verified estimator | Deferred · no implemented observation |
