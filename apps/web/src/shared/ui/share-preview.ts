import material from './share-material.js';
import type { MatchData, playerProfileSchema } from '@who-ruined/contracts';

type PlayerProfile = import('zod').infer<typeof playerProfileSchema>;
type Labels = Record<string, string>;
type Catalog = { languages: Record<string, Labels>; maps: Record<string, { name: string; image?: string | undefined }> };
type Target = NonNullable<ReturnType<typeof material.target>>;

const labels = ['round', 'unnamed', 'adaptive-mode', 'adaptive-classic', 'profile-unique-matches',
  'analytics-limit', 'analytics-half', 'analytics-ten', 'analytics-twenty', 'analytics-none', 'profile-match-vs-match',
  'analytics-result-win', 'analytics-result-loss', 'analytics-result-unknown', 'draw'];

function escape(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Only public identifiers select the data. Never reflect a caller-supplied title, image or redirect.
function render(html: string, origin: string, target: Target, language: string, catalog: Catalog, data: MatchData | PlayerProfile,
  history?: { steamId: string; matches: { map: string | null }[] }) {
  if (!/^https?:\/\/[a-zA-Z0-9._-]+(:[0-9]{1,5})?$/.test(origin)) return html;
  const text = Object.prototype.hasOwnProperty.call(catalog.languages, language)
    ? catalog.languages[language]! : catalog.languages.en!;
  const v = target.values;
  const parts: (string | undefined)[] = [];
  let title = text[target.key]!;
  let map: string | null | undefined;
  if ('matchId' in data) {
    if (!target.matchId || data.matchId !== target.matchId) return html;
    map = data.map;
    const first = v.compareA || target.player || v.focusPlayer;
    const name = (id: string) => {
      const row = data.players.find(p => p.id === id);
      return row && (row.displayName || text.unnamed);
    };
    if (first && !name(first) || v.compareB && !name(v.compareB)) return html;
    if (first && target.key === 'mr-progress') title = title.replace('{{name}}', () => name(first)!);
    else if (first) parts.push(name(first));
    if (v.compareB) parts.push(name(v.compareB));
    const round = v.timelineRound ? data.rounds.find(r => r.id === v.timelineRound) : data.rounds[data.rounds.length - 1];
    if (round && v.timelineRound) parts.push(text.round!.replace('{{round}}', String(round.ordinal)));
    if (round && data.teams.length === 2) {
      const scores = data.teams.map(team => round.scoreAfter[team.id]);
      if (scores.every(score => typeof score === 'number')) parts.push(scores.join(' : '));
    }
  } else {
    if (!target.steamId || data.steamId !== target.steamId) return html;
    parts.push(data.displayName || target.steamId);
    map = v.map;
    if (target.block.indexOf('profile-') === 0) parts.push(text['profile-unique-matches'] + ' · ' + data.matchCount);
    if (v.limit) parts.push(text['analytics-limit'] + ' · ' + v.limit);
    if (v.period) parts.push(text[({ half: 'analytics-half', '1': 'profile-match-vs-match', '10': 'analytics-ten',
      '20': 'analytics-twenty', none: 'analytics-none' } as Labels)[v.period]!]);
    if (v.outcome) parts.push(text[v.outcome === 'DRAW' ? 'draw' : 'analytics-result-' + v.outcome.toLowerCase()]);
    parts.push(v.from, v.to);
  }
  // Use the same artwork as the public profile header without claiming that the whole sample was on that map.
  const art = map || (target.steamId && history?.steamId === target.steamId ? history.matches?.[0]?.map : null);
  const cover = art && Object.prototype.hasOwnProperty.call(catalog.maps, art) ? catalog.maps[art] : undefined;
  if (map) parts.push(cover?.name || map);
  if (v.radar) parts.push(text[v.radar === 'classic' ? 'adaptive-classic' : 'adaptive-mode']);
  const side = v.scoreScope || v.metricsScope || v.compareScope || v.scope || v.side;
  if (side && side !== 'MATCH') parts.push(side);
  const detail = parts.filter(Boolean).join(' · ');
  const heading = title + ' · ' + (parts.find(Boolean) || target.matchId || target.steamId);
  const description = [title, detail, 'Who Ruined CS2'].filter(Boolean).join(' · ');
  const tag = (key: string, value: string) => '<meta property="og:' + key + '" content="' + escape(value) + '"/>';
  const tags = tag('title', heading) + tag('description', description) + tag('url', origin + target.path)
    + (cover?.image ? tag('image', origin + cover.image) : '');
  return html.replace(/<meta property="og:(title|description)"[^>]*>/g, '')
    .replace(/<meta name="description"[^>]*>/, () => '<meta name="description" content="' + escape(description) + '"/>')
    .replace(/<title>[^<]*<\/title>/, () => '<title>' + escape(description) + '</title>' + tags);
}

export default { labels, render };
