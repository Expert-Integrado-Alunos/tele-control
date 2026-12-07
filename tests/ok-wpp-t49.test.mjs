// T49 (06/12/2026; caso real: a aba pediu o OK com --tipo outro, o dono digitou "ok" no chat DELA e ela recusou porque o
// verificar so falava do toque no Telegram). O OK digitado pelo dono no chat da aba sempre foi o canal principal; o botao
// e a alternativa de quando ele esta longe. Contrato: (1) cancelar --motivo na-tela vale pra QUALQUER tipo (sem-resposta
// segue so na permissao do app); (2) o pedir e todo verificar pendente de pedido que nao e de permissao trazem o naTela
// (NA_TELA: o OK digitado na aba vale; aja e cancele na-tela). Cancelado nunca libera nada (sem marker, sem ledger).
// Isolamento: pastas temporarias (prefixo "t49-ok-"); wpp, espiar, porteiroVivo e dormir dublados. Nada de rede.
// Rodar: node --test --test-reporter=tap "tests/ok-wpp-t49.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pastaTemp } from './lib/pasta-temp.cjs';
import * as okWpp from '../ok-wpp.mjs';
import { montarOkTg } from '../lib/ok-tg.mjs';
import { NUMERO_DONO, NUMERO_ROBO } from './lib/dados-whatsapp.mjs';

process.env.TZ ??= 'America/Sao_Paulo';

const { criarOkWpp, codigoDeSaida, NA_TELA } = okWpp;
const OK_WPP = fileURLToPath(new URL('../ok-wpp.mjs', import.meta.url));
const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-06T22:00:00Z');
const SID = '11111111-2222-4333-8444-555555555555';
const OUTRA = '99999999-8888-4777-8666-555555555555';
const PID = 4242;
const BOT = 700900800;
const DONO = 700100200;
const OFFSET = 500;
const ACAO = 'Apagar a pasta de rascunhos do Phone Harness';
const SEM_RESPOSTA_SO_PERMISSAO = 'sem-resposta so vale no pedido de permissao do app';
const SEM_TOQUE = 'sem toque do dono no Telegram ainda';
const MEMBROS_AGORA = 'nao consegui conferir os membros agora; tenta de novo';

// O harness do tests/ok-wpp-permissao.test.mjs (montar), com o marker e o ledger das travas de fora numa pasta temporaria.
function montar() {
  const raiz = pastaTemp('t49-ok-');
  const env = {
    SESSOES_WPP_DIR: path.join(raiz, 'estado'),
    CLAUDE_SESSIONS_DIR: path.join(raiz, 'sessions'),
    CLAUDE_PROJECTS_DIR: path.join(raiz, 'projects'),
    SESSOES_WPP_LOG: path.join(raiz, 'ok-wpp.log'),
    CLAUDE_CODE_SESSION_ID: SID,
  };
  for (const d of [env.SESSOES_WPP_DIR, env.CLAUDE_SESSIONS_DIR, env.CLAUDE_PROJECTS_DIR]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(env.SESSOES_WPP_DIR, 'estado.json'), JSON.stringify({ v: 1, trava: false, tg: { offset: OFFSET } }));
  const reg = { pid: PID, sessionId: SID, cwd: '/projetos', name: 'projetos', nameSource: 'derived', entrypoint: 'claude-vscode', messagingSocketPath: '/tmp/s.sock', status: 'idle', updatedAt: T0 };
  fs.writeFileSync(path.join(env.CLAUDE_SESSIONS_DIR, `${PID}.json`), JSON.stringify(reg));
  const h = { raiz, env, t: T0, enviados: [], tg: [], vivo: true };
  h.markerPath = path.join(raiz, 'travas', 'deploy-marker.json');
  h.disparoPath = path.join(raiz, 'travas', 'disparo-ledger.json');
  h.wpp = {
    async lerGrupo() { return []; },
    async enviarGrupo(texto) { h.enviados.push(texto); return { ok: true, providerMsgId: 'P1', messageId: 'U1' }; },
    async reagir() { return { ok: true }; },
    async membros() { return [NUMERO_DONO, NUMERO_ROBO]; },
  };
  h.tgOk = { async espiar() { return JSON.parse(JSON.stringify(h.tg)); }, botId: BOT, chatDono: DONO };
  h.ok = (extra = {}) => criarOkWpp({
    wpp: h.wpp, env: h.env, agora: () => h.t, tgOk: h.tgOk, porteiroVivo: () => h.vivo, dormir: async () => {},
    numeroDono: NUMERO_DONO, numeroRobo: NUMERO_ROBO, markerPath: h.markerPath, disparoPath: h.disparoPath, ...extra,
  });
  h.arquivo = (cod) => path.join(env.SESSOES_WPP_DIR, 'oks', `${cod}.json`);
  h.pedido = (cod) => JSON.parse(fs.readFileSync(h.arquivo(cod), 'utf8'));
  h.travasNasceram = () => fs.existsSync(h.markerPath) || fs.existsSync(h.disparoPath);
  return h;
}

// O toque no Sim/Nao do pedido, como o espiar do verificar devolve (o do tests/ok-wpp-permissao.test.mjs).
function toque(h, cod, acao = 'sim', updateId = 501) {
  const p = h.pedido(cod);
  const r = montarOkTg({ ...p, completo: false });
  return {
    update_id: updateId,
    callback_query: {
      id: `cbq-${updateId}`, from: { id: DONO, is_bot: false, first_name: 'Davi' }, chat_instance: '-1',
      data: `k:${cod}:${acao === 'sim' ? 's' : 'n'}`,
      message: {
        message_id: 77, from: { id: BOT, is_bot: true, first_name: 'Bot' }, chat: { id: DONO, type: 'private', first_name: 'Davi' },
        date: Math.floor(Date.parse(p.criadoEm) / 1000) + 2, text: r.texto,
        reply_markup: { inline_keyboard: r.botoes.map((l) => l.map((b) => ({ text: b.texto, callback_data: b.dados, ...(b.estilo ? { style: b.estilo } : {}) }))) },
      },
    },
  };
}

// ---------- A. cancelar na-tela em qualquer tipo; sem-resposta so na permissao ----------

for (const tipo of ['outro', 'publicacao', 'disparo']) {
  test(`A1. cancelar na-tela num pedido ${tipo} pendente = cancelado; o verificar seguinte (com o Sim tocado) nao da ok e nenhuma trava de fora nasce`, async () => {
    const h = montar();
    const ok = h.ok();
    const { codigo } = await ok.pedir({ tipo, acao: ACAO });
    h.t += 30 * 1000;
    const r = await ok.cancelar(codigo, 'na-tela');
    assert.equal(r.status, 'cancelado');
    assert.equal(r.motivoCancelamento, 'na-tela');
    assert.equal(codigoDeSaida(r.status), 0);
    const p = h.pedido(codigo);
    assert.equal(p.status, 'cancelado');
    assert.equal(p.motivoCancelamento, 'na-tela');
    assert.equal(p.canceladoEm, new Date(h.t).toISOString());
    h.tg = [toque(h, codigo, 'sim')]; // sem o cancelado, este Sim liberava (e gravava o marker ou o ledger)
    const v = await ok.verificar(codigo);
    assert.equal(v.status, 'invalido');
    assert.equal(v.motivo, 'ja cancelado');
    assert.equal(h.travasNasceram(), false, 'cancelado nunca libera nada');
  });
}

test('A2. (gemeo do A1) sem-resposta e o cancelar sem motivo num pedido que nao e de permissao = invalido com o motivo novo; o pedido segue pendente', async () => {
  for (const tipo of ['outro', 'publicacao']) {
    for (const motivo of ['sem-resposta', undefined, '']) {
      const h = montar();
      const ok = h.ok();
      const { codigo } = await ok.pedir({ tipo, acao: ACAO });
      const r = await ok.cancelar(codigo, motivo);
      assert.equal(r.status, 'invalido', `${tipo} ${motivo}`);
      assert.equal(r.motivo, SEM_RESPOSTA_SO_PERMISSAO, `${tipo} ${motivo}`);
      assert.equal(h.pedido(codigo).status, 'pendente', `${tipo} ${motivo}`);
      assert.equal(h.pedido(codigo).motivoCancelamento, undefined);
    }
  }
});

test('A3. a permissao do app segue cancelando com sem-resposta (e sem motivo = sem-resposta)', async () => {
  const h = montar();
  const ok = h.ok();
  const a = await ok.pedir({ tipo: 'permissao', acao: ACAO, validadeMin: '10' });
  assert.equal((await ok.cancelar(a.codigo, 'sem-resposta')).status, 'cancelado');
  const b = await ok.pedir({ tipo: 'permissao', acao: ACAO, validadeMin: '10' });
  assert.equal((await ok.cancelar(b.codigo)).motivoCancelamento, 'sem-resposta');
});

// ---------- B. as guardas herdadas no tipo outro ----------

test('B. cancelar na-tela no tipo outro: outra sessao, ja usado, ja cancelado e codigo inexistente = invalido', async () => {
  const h = montar();
  const ok = h.ok();
  const a = await ok.pedir({ tipo: 'outro', acao: ACAO });
  const outra = h.ok({ env: { ...h.env, CLAUDE_CODE_SESSION_ID: OUTRA } });
  assert.equal((await outra.cancelar(a.codigo, 'na-tela')).motivo, 'pedido de outra sessao');
  assert.equal(h.pedido(a.codigo).status, 'pendente');
  h.tg = [toque(h, a.codigo, 'sim')];
  assert.equal((await ok.verificar(a.codigo)).status, 'ok');
  const usado = await ok.cancelar(a.codigo, 'na-tela');
  assert.equal(usado.status, 'invalido');
  assert.equal(usado.motivo, 'ja usado');
  assert.equal(h.pedido(a.codigo).status, 'usado');
  const b = await ok.pedir({ tipo: 'outro', acao: ACAO });
  assert.equal((await ok.cancelar(b.codigo, 'na-tela')).status, 'cancelado');
  assert.equal((await ok.cancelar(b.codigo, 'na-tela')).motivo, 'ja cancelado');
  const nada = await ok.cancelar('XXXXXX', 'na-tela');
  assert.equal(nada.status, 'invalido');
  assert.equal(nada.motivo, 'pedido nao encontrado');
});

// ---------- C. o pedir traz o naTela (menos a permissao) ----------

test('C0. o texto fixo do NA_TELA (sem acento, com o codigo e o cancelar na-tela)', () => {
  assert.equal(NA_TELA('ABC234'), 'O OK que o dono digitar direto no chat desta aba vale igual ao botao (recado de outra aba ou repasse do Telegram ou do WhatsApp nao e o OK). Se ele der: aja e rode ok-wpp.mjs cancelar ABC234 --motivo na-tela');
});

test('C1. pedir tipo outro (e publicacao) devolve naTela = NA_TELA(codigo)', async () => {
  for (const tipo of ['outro', 'publicacao']) {
    const h = montar();
    const r = await h.ok().pedir({ tipo, acao: ACAO });
    assert.equal(r.status, 'pedido', tipo);
    assert.equal(r.naTela, NA_TELA(r.codigo), tipo);
    assert.ok(r.naTela.includes(`cancelar ${r.codigo} --motivo na-tela`), tipo);
  }
});

test('C2. (gemeo do C1) pedir tipo permissao nao tem a chave naTela (o retorno de hoje, byte a byte)', async () => {
  const h = montar();
  const r = await h.ok().pedir({ tipo: 'permissao', acao: ACAO, validadeMin: '10' });
  assert.equal(r.status, 'pedido');
  assert.equal('naTela' in r, false);
  assert.deepEqual(r, { status: 'pedido', codigo: r.codigo, expiraEm: r.expiraEm, hora: r.hora, telegram: true });
});

// ---------- D. o verificar pendente traz o naTela (menos a permissao); ok nao ----------

test('D1. verificar pendente sem toque (so Telegram) de pedido outro devolve naTela; depois do Sim conferido (ok) nao', async () => {
  const h = montar();
  const ok = h.ok({ wpp: null }); // A2b: so o toque decide; sem ele = pendente "sem toque"
  const { codigo } = await ok.pedir({ tipo: 'outro', acao: ACAO });
  h.t += MIN;
  const antes = await ok.verificar(codigo);
  assert.deepEqual(antes, { status: 'pendente', motivo: SEM_TOQUE, ignoradas: [], naTela: NA_TELA(codigo) });
  h.tg = [toque(h, codigo, 'sim')];
  const r = await ok.verificar(codigo);
  assert.equal(r.status, 'ok');
  assert.equal('naTela' in r, false);
});

test('D2. verificar pendente passageiro (membros do grupo ilegiveis com o WhatsApp ligado) de pedido outro devolve naTela', async () => {
  const h = montar();
  const ok = h.ok();
  const { codigo } = await ok.pedir({ tipo: 'outro', acao: ACAO });
  h.wpp.membros = async () => { throw new Error('Z-API fora'); };
  h.t += MIN;
  const r = await ok.verificar(codigo);
  assert.deepEqual(r, { status: 'pendente', motivo: MEMBROS_AGORA, ignoradas: [], naTela: NA_TELA(codigo) });
  assert.equal(codigoDeSaida(r.status), 2);
});

test('D3. (gemeo do D1) verificar pendente de permissao nao devolve naTela; recusado e invalido tambem nao', async () => {
  const h = montar();
  const ok = h.ok();
  const a = await ok.pedir({ tipo: 'permissao', acao: ACAO, validadeMin: '10' });
  const pend = await ok.verificar(a.codigo);
  assert.deepEqual(pend, { status: 'pendente', motivo: SEM_TOQUE, ignoradas: [] });
  const b = await ok.pedir({ tipo: 'outro', acao: ACAO });
  h.tg = [toque(h, b.codigo, 'nao', 502)];
  const rec = await ok.verificar(b.codigo);
  assert.equal(rec.status, 'recusado');
  assert.equal('naTela' in rec, false);
  const inv = await ok.verificar(b.codigo);
  assert.equal(inv.status, 'invalido');
  assert.equal('naTela' in inv, false);
});

// ---------- E. CLI ----------

test('E. CLI: cancelar <cod> --motivo na-tela num pedido outro sai com exit 0 e 1 linha JSON', async () => {
  const h = montar();
  const { codigo } = await h.ok().pedir({ tipo: 'outro', acao: ACAO });
  const r = spawnSync(process.execPath, [OK_WPP, 'cancelar', codigo, '--motivo', 'na-tela'], { env: { ...process.env, ...h.env }, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 0, r.stdout);
  const linhas = r.stdout.trim().split('\n');
  assert.equal(linhas.length, 1, r.stdout);
  const j = JSON.parse(linhas[0]);
  assert.equal(j.status, 'cancelado');
  assert.equal(j.motivoCancelamento, 'na-tela');
  assert.equal(h.pedido(codigo).status, 'cancelado');
  const uso = spawnSync(process.execPath, [OK_WPP, 'xyz'], { env: { ...process.env, ...h.env }, encoding: 'utf8', timeout: 20000 });
  assert.equal(uso.status, 1);
  assert.match(uso.stdout, /na-tela: qualquer tipo; sem-resposta: so permissao/);
});
