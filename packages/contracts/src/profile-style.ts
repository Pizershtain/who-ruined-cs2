import { z } from 'zod';

export const playerRoleIdSchema = z.enum([
  'Entry Fragger', 'Second Entry', 'Support', 'Lurker', 'Anchor', 'Rotator', 'Bomb Carrier', 'Flex', 'AWPer', 'Rifler',
]);
export type PlayerRoleId = z.infer<typeof playerRoleIdSchema>;
export const playerStyleScopeSchema = z.enum(['MATCH', 'T', 'CT']);
// Applicability metadata shared by the classifier and the projection of played rounds.
export const profileRoleSides: Partial<Record<PlayerRoleId, 'T' | 'CT'>> = {
  'Entry Fragger': 'T', 'Second Entry': 'T', Lurker: 'T', 'Bomb Carrier': 'T',
  Anchor: 'CT', Rotator: 'CT',
};
export const profileStyleHeader = 'X-Profile-Style';
export const profileStyleRevision = 2;
export const profileStyleWindows = ['ALL', '10', '20'] as const;
export const profileTraits = [
  'open.contact.participation', 'weapon.active.share.awp', 'weapon.active.share.rifle',
  'position.site.dwell', 'position.split.share',
] as const;
export type ProfileTrait = typeof profileTraits[number];
const trait = z.enum(profileTraits);
const count = z.number().int().nonnegative();
const fraction = z.number().min(0).max(1);
const positive = count.positive();

// Only compatible, scoped measurements cross the private publication boundary.
// A missing key is an unknown opportunity. Zero requires an assessed match.
const opportunity = z.strictObject({
  episodes: count, observed: positive, expected: positive,
}).refine(row => row.episodes <= row.observed && row.observed <= row.expected);
const traitSample = z.strictObject({
  numerator: z.number().nonnegative(), denominator: z.number().positive(), partial: z.boolean(),
}).refine(row => row.numerator <= row.denominator);
export const profileStyleSourceSchema = z.strictObject({
  version: z.literal('profile-style-source@1'),
  // Absence identifies the original projection. Keep it readable during feed replay.
  projectionRevision: z.literal(profileStyleRevision).optional(),
  classifier: z.literal('player-roles@1'),
  scopes: z.record(playerStyleScopeSchema, z.strictObject({
    roles: z.partialRecord(playerRoleIdSchema, opportunity),
    traits: z.partialRecord(trait, traitSample),
  })),
});
export type ProfileStyleSource = z.infer<typeof profileStyleSourceSchema>;
export type ProfileStyleSample = ProfileStyleSource['scopes']['MATCH'];

const roleSummary = z.strictObject({
  role: playerRoleIdSchema, matches: positive, observedMatches: positive,
  episodes: positive, observedRounds: positive, expectedRounds: positive,
  strength: fraction, frequency: fraction, stability: fraction.nullable(),
  change: z.number().min(-1).max(1).nullable(),
}).refine(r => r.matches <= r.observedMatches && r.episodes <= r.observedRounds && r.observedRounds <= r.expectedRounds);
export type ProfileRoleSummary = z.infer<typeof roleSummary>;

const scopeSummary = z.strictObject({
  availability: z.enum(['STABLE','SITUATIONAL','INSUFFICIENT_DATA','NO_PATTERN']),
  primary: roleSummary.nullable(), additional: z.array(roleSummary),
  situational: z.array(roleSummary),
  traits: z.partialRecord(trait, z.strictObject({
    percent: z.number().min(0).max(100), observedMatches: positive, partial: z.boolean(),
  })),
}).refine(s => (s.availability === 'STABLE') === !!s.primary && (s.primary || !s.additional.length)
  && new Set([...(s.primary ? [s.primary] : []), ...s.additional, ...s.situational].map(row => row.role)).size
    === Number(!!s.primary) + s.additional.length + s.situational.length);
export const profileStyleSchema = z.strictObject({
  version: z.literal('profile-style@1'), source: z.literal('profile-style-source@1'),
  windows: z.record(z.enum(profileStyleWindows), z.strictObject({
    matches: positive, comparisonMatches: count,
    ordering: z.enum(['PLAYED','UPLOADED','MIXED']).optional(),
    scopes: z.record(playerStyleScopeSchema, scopeSummary),
  })),
});
export type ProfileStyle = z.infer<typeof profileStyleSchema>;
