// The browser and the HTML preview server use the same public routes and query allowlist.
// Keep this module independent of React, Node and browser globals (also runs in nginx).
const match = {
  overview: 'report', awards: 'awards-label', scoreboard: 'scoreboard', metrics: 'mr-stats',
  statistics: 'comparison', progress: 'mr-progress',
};
const player = {
  'player-cover': 'eyebrow', 'player-overview': 'player-overview', 'player-rating': 'active-rating',
  'player-sides': 'player-sides', 'player-events': 'events', 'player-statistics': 'statistics',
  'player-radar': 'radar-title', 'player-timeline': 'mr-progress', 'player-comparison': 'comparison',
};
const profile = {
  'profile-stats': 'profile-statistics', 'profile-results': 'profile-results-awards',
  'profile-performance': 'profile-metrics', 'profile-rating': 'profile-h3-breakdown', 'profile-style': 'profile-playing-style',
  'analysis-selection': 'analytics-overview', 'analysis-maps': 'analytics-maps', 'analysis-comparison': 'analytics-compare',
  'analysis-radar': 'profile-radar-periods', 'analysis-changes': 'analytics-insights',
};
const keys = Object.assign({}, match, player, profile);
type Section = keyof typeof keys;
type Args = Record<string, string | string[] | undefined>;
const id = /^[a-zA-Z0-9][a-zA-Z0-9:_.-]{0,159}$/;
const side = /^(MATCH|CT|T)$/;
const pair = { compareA: id, compareB: id, compareScope: side };
const date = /^\d{4}-\d{2}-\d{2}$/;
const filters = { limit: /^(10|20|40)$/, map: /^[a-z0-9_][a-z0-9_-]{0,63}$/i, outcome: /^(WIN|LOSS|DRAW|UNKNOWN)$/, from: date, to: date };
const period = Object.assign({ period: /^(half|1|10|20|none)$/ }, filters);
const options: Partial<Record<Section, Record<string, RegExp>>> = {
  scoreboard: { scoreScope: side, scoreSort: /^[a-zA-Z0-9_-]{1,64}$/, scoreDir: /^(asc|desc)$/, focusPlayer: id },
  statistics: pair, 'player-comparison': pair,
  progress: { focusPlayer: id, timelineRound: id }, 'player-timeline': { timelineRound: id },
  metrics: { metricsScope: side, focusPlayer: id }, 'player-statistics': { metricsScope: side },
  'player-radar': { radar: /^(classic|adaptive)$/, scope: side },
  'profile-stats': { side }, 'analysis-selection': Object.assign({ side }, filters),
  'analysis-maps': Object.assign({ sort: /^(count|winRate)$/ }, filters),
  'analysis-comparison': period, 'analysis-changes': period, 'analysis-radar': period,
};
function target(path: string, section: string, args: Args, lang: string) {
  if (typeof section !== 'string') return null;
  const report = /^\/matches\/([a-zA-Z0-9][a-zA-Z0-9_.-]{0,159})(?:\/players\/([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}))?$/.exec(path);
  const account = /^\/players\/(\d{17})$/.exec(path);
  const owner = report ? (report[2] ? player : match) : account ? profile : null;
  if (!owner || !Object.prototype.hasOwnProperty.call(owner, section)) return null;
  const block = section as Section;
  const allowed = options[block] || {};
  const values: Record<string, string> = {};
  const query = ['share=' + block, 'hl=' + (/^[a-z]{2}$/.test(lang) ? lang : 'en')];
  for (const key of Object.keys(allowed)) {
    const value = args[key];
    if (typeof value !== 'string' || !allowed[key]!.test(value)) continue;
    values[key] = value;
    query.push(key + '=' + encodeURIComponent(value));
  }
  return {
    path: path + '?' + query.join('&'), block, values, key: keys[block], player: report?.[2],
    api: '/api/v1' + (report ? '/matches/' + report[1] : path + '/profile'),
    matchId: report?.[1], steamId: account?.[1],
    history: account && !values.map ? '/api/v1' + path + '/profile/matches?limit=3' : undefined,
  };
}

export default { target, keys };
