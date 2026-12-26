import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { playerProfileSchema } from '@who-ruined/contracts';
import { syntheticMatch } from '../../preview/fixtures.js';
import { supportedLanguages } from '../i18n/locale-catalog.js';
import { publicShareLink, socialLinks } from './share-links.js';
import material from './share-material.js';
import preview from './share-preview.js';

const origin = 'https://example.org';
const match = '/matches/' + syntheticMatch.matchId;
const owner = match + '/players/sample-player-0';
const profile = playerProfileSchema.parse(JSON.parse(readFileSync(new URL('../../../../../docs/examples/player-profile-mixed-data.json', import.meta.url), 'utf8')).profile);
const publicPath = '/players/' + profile.steamId;
const html = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8');
const sections = [
  [match, 'overview awards scoreboard metrics progress statistics'],
  [owner, 'player-cover player-overview player-rating player-radar player-sides player-events player-statistics player-timeline player-comparison'],
  [publicPath, 'profile-stats profile-results profile-performance profile-rating profile-style analysis-selection analysis-comparison analysis-radar analysis-maps analysis-changes'],
] as const;

it('addresses every public block in all languages and preserves the exact nested URL', () => {
  const blocks = sections.flatMap(([, ids]) => ids.split(' '));
  expect(Object.keys(material.keys).sort()).toEqual(blocks.sort());
  for (const language of supportedLanguages) {
    for (const [path, ids] of sections) for (const id of ids.split(' ')) {
      const expected = origin + path + '?share=' + id + '&hl=' + language + '#' + id;
      const link = publicShareLink(origin, path + '?auth=secret&token=secret&next=/login', id, language);
      expect(link?.href).toBe(expected);
      const text = 'Ёж & 王 + 30% #1? / "א" 🐱';
      const links = socialLinks(expected, text);
      const vk = new URL(links.VK);
      const tg = new URL(links.Telegram);
      expect(vk.origin + vk.pathname).toBe('https://vk.ru/share.php');
      expect(tg.origin + tg.pathname).toBe('https://t.me/share/url');
      expect([...vk.searchParams]).toEqual([['url', expected]]);
      expect([...tg.searchParams]).toEqual([['url', expected], ['text', text]]);
    }
  }
});

it('keeps only section-specific state and rejects private routes, credentials and unrelated hashes', () => {
  for (const path of ['/profile', '/profile/analytics', '/auth/steam', '/preview/test', 'https://user:pass@example.org' + match,
    '//other.example' + match, match + '#private', owner + '#scoreboard', publicPath + '#ac-about']) {
    expect(publicShareLink(origin, path, 'overview', 'en')).toBeNull();
  }
  const link = (path: string) => publicShareLink(origin, path, '', 'ru')?.href;
  expect(link(match + '?scoreDir=desc&focusPlayer=a%3A1&metricsScope=T&scoreScope=CT&scoreSort=adr#scoreboard'))
    .toContain('scoreScope=CT&scoreSort=adr&scoreDir=desc&focusPlayer=a%3A1#scoreboard');
  expect(link(owner + '?scope=T&radar=classic&metricsScope=CT#player-radar')).toContain('radar=classic&scope=T#player-radar');
  expect(link(match + '?compareA=x&compareB=y&compareScope=T#statistics')).toContain('compareA=x&compareB=y&compareScope=T#statistics');
  expect(link(match + '?focusPlayer=x&timelineRound=round_5#progress')).toContain('focusPlayer=x&timelineRound=round_5#progress');
  expect(link(owner + '?metricsScope=T&metricsScope=CT#player-statistics')).not.toContain('metricsScope');
  expect(link(publicPath + '?period=20&map=de_dust2&limit=10&from=2026-01-02&outcome=WIN&side=T#analysis-radar'))
    .toContain('period=20&limit=10&map=de_dust2&outcome=WIN&from=2026-01-02#analysis-radar');
});

it('serves bound, escaped metadata before JavaScript, with a checked map image and no private fields', () => {
  const target = material.target(owner, 'player-timeline', { timelineRound: 'sample-round-2' }, 'ru')!;
  const catalog = {
    maps: { de_mirage: { name: 'Mirage', image: '/maps/cover.jpg' } },
    languages: { ru: { 'mr-progress': 'Ход игры {{name}}', round: 'Раунд {{round}}', 'profile-statistics': 'Статистика',
      'profile-unique-matches': 'Матчи' } },
  };
  const report = structuredClone(syntheticMatch);
  report.players[0]!.displayName = 'A & "$&"><script>evil';
  const page = preview.render(html, origin, target, 'ru', catalog, report);
  expect(page.match(/property="og:title"/g)).toHaveLength(1);
  expect(page).toContain('Ход игры A &amp; &quot;$&amp;&quot;&gt;&lt;script&gt;evil');
  expect(page).toContain('Раунд 3');
  expect(page).toContain('https://example.org/maps/cover.jpg');
  expect(page).not.toContain(report.fileSha256);
  expect(preview.render(html, origin, target, 'ru', catalog, { ...report, matchId: 'other' })).toBe(html);
  expect(preview.render(html, 'https://bad/"><script>', target, 'ru', catalog, report)).toBe(html);
  const selected = material.target(publicPath, 'profile-stats', { side: 'CT' }, 'ru')!;
  const history = { steamId: profile.steamId, matches: [{ map: 'de_mirage' }] };
  expect(preview.render(html, origin, selected, 'ru', catalog, profile, history)).toContain('https://example.org/maps/cover.jpg');
  expect(preview.render(html, origin, selected, 'ru', catalog, profile, { ...history, steamId: 'other' })).not.toContain('og:image');
  expect(preview.render(html, origin, selected, 'ru', catalog, profile)).toContain('Статистика · Synthetic Nova · Матчи · ' + profile.matchCount + ' · CT');
});
