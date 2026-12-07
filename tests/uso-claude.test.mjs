// Testes de lib/uso-claude.mjs (T48: a conta do Claude em uso e os limites de 5 horas e semanal no topo do painel).
// Por que existe: o painel do Telegram mostra a conta ativa e os limites lidos dos 2 arquivos JSON que o Claude Monitor
// grava na pasta de logs; arquivo que falta, JSON torto ou dado que nao se le nunca derrubam o painel (null).
// Isolamento: so arquivos de mentira numa pastaTemp (ou o `ler` injetado); dado inventado (nunca os arquivos reais).
// O modulo entra por import dinamico em cada teste: no codigo de antes ele nao existe e cada teste fica vermelho sozinho.
// Rodar: node --test --test-reporter=tap "tests/uso-claude.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pastaTemp } from './lib/pasta-temp.cjs';

const modulo = () => import('../lib/uso-claude.mjs');
const MIN = 60 * 1000;
const EMAIL = 'fulano@exemplo.test';
const FETCHED = 1796571456.49; // 2026-12-06T15:37:36.490Z (segundos, com fracao)
const TICK = { ts: 1796571504.99, pid: 123, active: EMAIL, fetched: FETCHED };
const limites = () => [
  { key: 'session', percent: 21, resets_at: '2026-12-06T20:00:00+00:00' },
  { key: 'weekly_all', percent: 42, resets_at: '2026-12-08T07:00:00+00:00' },
  { key: 'weekly_scoped', percent: 39, resets_at: '2026-12-08T07:00:00+00:00' },
];
// As contas do exemplo do brief; `mudar(conta)` mexe na copia antes de gravar
function contas(mudar = () => {}) {
  const conta = {
    display: 'Conta Um',
    reset_session: '2026-12-06T20:00:00.068+00:00',
    reset_weekly: '2026-12-08T07:00:00.46+00:00',
    last_usage: { limits: limites(), fetched: FETCHED },
  };
  mudar(conta);
  return { [EMAIL]: conta };
}
const SESSAO = { pct: 21, zeraEm: '2026-12-06T20:00:00.000Z' };
const SEMANA = { pct: 42, zeraEm: '2026-12-08T07:00:00.000Z' };
const AGORA = FETCHED * 1000 + MIN;

// Pasta nova com os 2 arquivos: objeto = JSON dele; texto = o texto cru; undefined = o arquivo nao existe
function pasta(tick, cts, { ARQ_TICK, ARQ_CONTAS }) {
  const dir = pastaTemp('uso-claude-');
  const gravar = (nome, v) => {
    if (v !== undefined) fs.writeFileSync(path.join(dir, nome), typeof v === 'string' ? v : JSON.stringify(v));
  };
  gravar(ARQ_TICK, tick);
  gravar(ARQ_CONTAS, cts);
  return dir;
}

test('T48 L0. as constantes: os nomes dos 2 arquivos do Claude Monitor e os 15 min do dado velho', async () => {
  const m = await modulo();
  assert.equal(m.ARQ_TICK, 'context-tray-tick.json');
  assert.equal(m.ARQ_CONTAS, 'context-tray-accounts.json');
  assert.equal(m.USO_VELHO_MS, 15 * MIN);
});

test('T48 L1. feliz: o exemplo com agoraMs 1 min depois do fetched = conta (display), sessao e semana com o ISO do resets_at; sem a chave de; o weekly_scoped fica de fora', async () => {
  const m = await modulo();
  const dir = pasta(TICK, contas(), m);
  const r = m.lerUsoClaude({ dir, agoraMs: AGORA });
  assert.deepEqual(r, { conta: 'Conta Um', sessao: SESSAO, semana: SEMANA });
  assert.equal(Object.hasOwn(r, 'de'), false);
  // o mesmo pelo ler injetado (sem disco)
  const textos = { [path.join('X', m.ARQ_TICK)]: JSON.stringify(TICK), [path.join('X', m.ARQ_CONTAS)]: JSON.stringify(contas()) };
  assert.deepEqual(m.lerUsoClaude({ dir: 'X', agoraMs: AGORA, ler: (arq) => textos[arq] }), { conta: 'Conta Um', sessao: SESSAO, semana: SEMANA });
});

test('T48 L2. session com resets_at null e percent 0: reset_session no futuro = o zeraEm dele; o par com reset_session no passado = zeraEm null', async () => {
  const m = await modulo();
  const semReset = (reset) => contas((c) => {
    c.reset_session = reset;
    c.last_usage.limits[0] = { key: 'session', percent: 0, resets_at: null };
  });
  const futuro = m.lerUsoClaude({ dir: pasta(TICK, semReset('2026-12-06T20:00:00.068+00:00'), m), agoraMs: AGORA });
  assert.deepEqual(futuro.sessao, { pct: 0, zeraEm: '2026-12-06T20:00:00.000Z' });
  assert.deepEqual(futuro.semana, SEMANA);
  const passado = m.lerUsoClaude({ dir: pasta(TICK, semReset('2026-12-06T15:00:00.000+00:00'), m), agoraMs: AGORA });
  assert.deepEqual(passado.sessao, { pct: 0, zeraEm: null });
  // reset_session torto tambem nao vale
  const torto = m.lerUsoClaude({ dir: pasta(TICK, semReset('amanha'), m), agoraMs: AGORA });
  assert.deepEqual(torto.sessao, { pct: 0, zeraEm: null });
});

test('T48 L3. dado velho: agoraMs 16 min depois do fetched = de (o fetched truncado no minuto); o par com 14 min (e o de 15 min cravados) = sem de', async () => {
  const m = await modulo();
  const dir = pasta(TICK, contas(), m);
  const velho = m.lerUsoClaude({ dir, agoraMs: FETCHED * 1000 + 16 * MIN });
  assert.deepEqual(velho, { conta: 'Conta Um', sessao: SESSAO, semana: SEMANA, de: '2026-12-06T15:37:00.000Z' });
  for (const min of [14, 15]) {
    const fresco = m.lerUsoClaude({ dir, agoraMs: FETCHED * 1000 + min * MIN });
    assert.equal(Object.hasOwn(fresco, 'de'), false, `${min} min`);
  }
  // fetched que nao e numero = sem de
  const semFetched = m.lerUsoClaude({ dir: pasta(TICK, contas((c) => { c.last_usage.fetched = '1796571456'; }), m), agoraMs: FETCHED * 1000 + 60 * MIN });
  assert.equal(Object.hasOwn(semFetched, 'de'), false);
});

test('T48 L4. null: sem o tick; sem as contas; JSON torto em cada um; active numero; conta ativa fora da lista; active __proto__ e constructor; os 2 limites ilegiveis; dir vazio; ler que lanca = null, sem lancar', async () => {
  const m = await modulo();
  const casos = [
    ['sem o tick', undefined, contas()],
    ['sem as contas', TICK, undefined],
    ['tick torto', '{"active": ', contas()],
    ['contas tortas', TICK, '{nao e json'],
    ['tick array', [TICK], contas()],
    ['contas array', TICK, [contas()]],
    ['tick null', 'null', contas()],
    ['active numero', { ...TICK, active: 7 }, contas()],
    ['conta fora da lista', { ...TICK, active: 'outro@exemplo.test' }, contas()],
    ['active __proto__', { ...TICK, active: '__proto__' }, contas()],
    ['active constructor', { ...TICK, active: 'constructor' }, contas()],
    ['conta nao objeto', TICK, { [EMAIL]: 'Conta Um' }],
    ['os 2 limites ilegiveis', TICK, contas((c) => { c.last_usage.limits = c.last_usage.limits.map((x) => ({ ...x, percent: 'x' })); })],
    ['sem last_usage', TICK, contas((c) => { delete c.last_usage; })],
    ['limits nao lista', TICK, contas((c) => { c.last_usage.limits = {}; })],
  ];
  for (const [nome, tick, cts] of casos) {
    assert.equal(m.lerUsoClaude({ dir: pasta(tick, cts, m), agoraMs: AGORA }), null, nome);
  }
  for (const dir of ['', undefined, null, 7, ['x']]) {
    assert.equal(m.lerUsoClaude({ dir, agoraMs: AGORA }), null, `dir ${JSON.stringify(dir)}`);
  }
  assert.equal(m.lerUsoClaude(), null, 'sem argumento');
  let r;
  assert.doesNotThrow(() => { r = m.lerUsoClaude({ dir: 'X', agoraMs: AGORA, ler: () => { throw new Error('EACCES'); } }); });
  assert.equal(r, null, 'ler que lanca');
});

test('T48 L5. bordas: percent 120 = 100, -3 = 0, 41.6 = 42; display com quebra e 60 caracteres = 1 linha de 40; sem display = a parte antes do @; so a semana legivel = sessao null e semana preenchida', async () => {
  const m = await modulo();
  const comPct = (pct) => contas((c) => { c.last_usage.limits[0].percent = pct; });
  for (const [pct, esperado] of [[120, 100], [-3, 0], [41.6, 42]]) {
    assert.equal(m.lerUsoClaude({ dir: pasta(TICK, comPct(pct), m), agoraMs: AGORA }).sessao.pct, esperado, String(pct));
  }
  const longo = `Conta\n  com nome ${'x'.repeat(60)}`;
  const r1 = m.lerUsoClaude({ dir: pasta(TICK, contas((c) => { c.display = longo; }), m), agoraMs: AGORA });
  assert.equal(r1.conta, `Conta com nome ${'x'.repeat(60)}`.slice(0, 40));
  assert.equal(r1.conta.length, 40);
  for (const display of [undefined, '', '   ', 7, null]) {
    const r = m.lerUsoClaude({ dir: pasta(TICK, contas((c) => { c.display = display; }), m), agoraMs: AGORA });
    assert.equal(r.conta, 'fulano', JSON.stringify(display));
  }
  const soSemana = contas((c) => { c.last_usage.limits = c.last_usage.limits.filter((x) => x.key !== 'session'); });
  assert.deepEqual(m.lerUsoClaude({ dir: pasta(TICK, soSemana, m), agoraMs: AGORA }), { conta: 'Conta Um', sessao: null, semana: SEMANA });
  // resets_at que o Date.parse nao aceita = zeraEm null (a semana nao tem o reset da conta como reserva)
  const semanaTorta = contas((c) => { c.last_usage.limits[1].resets_at = 'logo'; });
  assert.deepEqual(m.lerUsoClaude({ dir: pasta(TICK, semanaTorta, m), agoraMs: AGORA }).semana, { pct: 42, zeraEm: null });
});

test('T48 L6. o zeraEm sai arredondado pro minuto mais proximo: o desvio real pros 2 lados do minuto cheio (19:59:59.613 e 20:00:00.294) = retornos iguais; 20:00:29.999 = 20:00 e 20:00:30 = 20:01; o mesmo pelo reset_session; o reset_session 20 s antes do agoraMs nao vale nem arredondando pra depois; o par com 1 minuto depois = zeraEm diferente', async () => {
  const m = await modulo();
  const ler = (cts) => m.lerUsoClaude({ dir: pasta(TICK, cts, m), agoraMs: AGORA });
  // o Monitor grava a hora de zerar com um desvio de fracao de segundo em volta do minuto cheio, pros 2 lados (medido em
  // 06/12/2026: 19:59:59.613038, 06:59:59.613062, 21:10:00.294362, 07:00:00.531858)
  const comResets = (sessao, semana) => contas((c) => {
    c.last_usage.limits[0].resets_at = sessao;
    c.last_usage.limits[1].resets_at = semana;
  });
  const a = ler(comResets('2026-12-06T19:59:59.613038+00:00', '2026-12-08T06:59:59.613062+00:00'));
  const b = ler(comResets('2026-12-06T20:00:00.294362+00:00', '2026-12-08T07:00:00.531858+00:00'));
  assert.deepEqual(a, b);
  assert.equal(a.sessao.zeraEm, '2026-12-06T20:00:00.000Z');
  assert.equal(a.semana.zeraEm, '2026-12-08T07:00:00.000Z');
  // a borda do arredondamento: 29.999 s fica no minuto, 30 s cravados sobem pro seguinte
  const antesDoMeio = ler(comResets('2026-12-06T20:00:29.999+00:00', '2026-12-08T07:00:29.999+00:00'));
  assert.equal(antesDoMeio.sessao.zeraEm, '2026-12-06T20:00:00.000Z');
  assert.equal(antesDoMeio.semana.zeraEm, '2026-12-08T07:00:00.000Z');
  const meio = ler(comResets('2026-12-06T20:00:30.000+00:00', '2026-12-08T07:00:30.000+00:00'));
  assert.equal(meio.sessao.zeraEm, '2026-12-06T20:01:00.000Z', 'arredonda, nao trunca');
  assert.equal(meio.semana.zeraEm, '2026-12-08T07:01:00.000Z', 'arredonda, nao trunca');
  // a session sem resets_at: o reset_session da conta, arredondado do mesmo jeito
  const semReset = (reset) => contas((c) => {
    c.reset_session = reset;
    c.last_usage.limits[0] = { key: 'session', percent: 0, resets_at: null };
  });
  const ra = ler(semReset('2026-12-06T19:59:59.613+00:00'));
  const rb = ler(semReset('2026-12-06T20:00:00.294362+00:00'));
  assert.deepEqual(ra, rb);
  assert.equal(ra.sessao.zeraEm, '2026-12-06T20:00:00.000Z');
  assert.equal(ler(semReset('2026-12-06T20:00:30.000+00:00')).sessao.zeraEm, '2026-12-06T20:01:00.000Z', 'reset_session: arredonda');
  // o "depois de agoraMs" compara o instante original: 14 s depois do AGORA (15:38:36.490) vale e sai 15:39:00
  assert.equal(ler(semReset('2026-12-06T15:38:50+00:00')).sessao.zeraEm, '2026-12-06T15:39:00.000Z');
  // o par: 20 s ANTES do agoraMs (15:38:30 com agoraMs 15:38:50) nao vale, mesmo o arredondado (15:39:00) caindo depois
  const antes = m.lerUsoClaude({ dir: pasta(TICK, semReset('2026-12-06T15:38:30.000+00:00'), m), agoraMs: Date.parse('2026-12-06T15:38:50.000Z') });
  assert.deepEqual(antes.sessao, { pct: 0, zeraEm: null });
  // o par: 1 minuto depois = outro zeraEm (o painel vivo edita)
  const depois = ler(comResets('2026-12-06T20:01:00.2+00:00', '2026-12-08T07:00:00.447076+00:00'));
  assert.equal(depois.sessao.zeraEm, '2026-12-06T20:01:00.000Z');
  assert.notDeepEqual(depois, a);
});
