import { readFileSync } from 'node:fs';
import type { PlayerSplit } from '@who-ruined/contracts';
import { createInstance } from 'i18next';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { previewData } from '../../preview/fixtures.js';
import { RoundTimeline } from './RoundTimeline.js';

const i18n = createInstance();
const ru = JSON.parse(readFileSync(new URL('../../shared/i18n/locales/ru/match.json', import.meta.url), 'utf8')) as Record<string, string>;
await i18n.init({ lng: 'ru', resources: { ru: { match: ru } } });

function fixture(played: number[]) {
  const { match, analytics } = previewData('available');
  match.rounds = match.rounds.slice(0, 4);
  match.events = [];
  const player = match.players[0]!;
  const metrics = analytics!.players[player.id]!;
  const split = (roundsPlayed: number): PlayerSplit => ({
    roundsPlayed, kills: 0, deaths: roundsPlayed, assists: 0, headshots: 0, enemyDamage: 0, adr: 0, heDamage: 0, partial: false,
  });
  metrics.analytics!.roundsPlayed = played.length;
  metrics.analytics!.splits = {
    schemaVersion: 'player-splits@1', CT: split(played.length), T: split(0),
    timeline: played.map((n, i) => ({ ...split(i + 1), roundId: match.rounds[n - 1]!.id, roundKills: 0 })),
  };
  function event(roundNumber: number, kind: 'PLAYER_DEATH' | 'PLAYER_DISCONNECT' | 'PLAYER_CONNECT_FULL', actorId: string | null) {
    const round = match.rounds[roundNumber - 1]!;
    const rowIndex = match.events.length;
    match.events.push({
      id: 'event-' + rowIndex, roundId: round.id, kind, tick: round.startTick + 100 + rowIndex,
      actorId, targetId: kind === 'PLAYER_DEATH' ? player.id : null, assisterId: null,
      attrs: {}, source: { eventName: kind.toLowerCase(), rowIndex },
    });
  }
  function render(selected: number, playerReport = true) {
    const path = '/?timelineRound=' + match.rounds[selected - 1]!.id;
    const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><MemoryRouter initialEntries={[path]}>
      <RoundTimeline match={match} player={player} metrics={metrics} pending={false} playerReport={playerReport}/>
    </MemoryRouter></I18nextProvider>);
    const buttons = html.split('class="wr-timeline-track"')[1]!.split('</div>')[0]!.match(/<button .*?<\/button>/gu)!;
    return { html, buttons };
  }
  return { event, render, player: player.id, other: match.players[5]!.id };
}

it('keeps every counted round and distinguishes a measured zero from a missing snapshot', () => {
  const { render } = fixture([1, 2, 3, 4]);
  const { html, buttons } = render(4);
  expect(buttons).toHaveLength(4);
  expect(buttons[3]).toContain('<span></span>');
  expect(html).toContain('wr-timeline-summary');
  expect(html).not.toContain('wr-timeline-disconnect');
});

it('shows missing rounds without inferring a disconnect from absence, another player or a reconnect', () => {
  const { event, render, player, other } = fixture([1, 3]);
  event(2, 'PLAYER_DISCONNECT', other);
  event(2, 'PLAYER_DISCONNECT', null);
  event(2, 'PLAYER_CONNECT_FULL', player);
  const { html, buttons } = render(2);
  expect(buttons).toHaveLength(4);
  expect(buttons[1]).toContain('aria-pressed="true"');
  expect(buttons[1]).toContain('<span>—</span>');
  expect(html).not.toContain('wr-timeline-summary');
  expect(html).not.toContain('wr-timeline-disconnect');
  expect(render(3).html).toContain('wr-timeline-summary');
});

it('marks a disconnect before or after death and without a counted round, once per round', () => {
  const { event, render, player, other } = fixture([1, 2, 4]);
  event(1, 'PLAYER_DISCONNECT', player);
  event(1, 'PLAYER_DEATH', other);
  event(2, 'PLAYER_DEATH', other);
  event(2, 'PLAYER_DISCONNECT', player);
  event(3, 'PLAYER_DISCONNECT', player);
  event(3, 'PLAYER_DISCONNECT', player);
  const { html, buttons } = render(3);
  expect(html.match(/wr-timeline-disconnect/gu)).toHaveLength(3);
  for (const button of buttons.slice(0, 3)) {
    expect(button).toContain('title="Игрок отключился в этом раунде"');
    expect(button).toMatch(/aria-label="[^"]+Игрок отключился в этом раунде"/u);
    expect(button).toContain('wr-timeline-disconnect');
  }
  expect(html).toContain('Игрок отключился в этом раунде</strong>');
  expect(render(2, false).buttons).toHaveLength(3);
  expect(render(2, false).html).not.toContain('wr-timeline-disconnect');
});
