// Testes da T52 (PLANO-TELEGRAM.md, "T52 — o pedido de permissão do app sem o comando na mensagem"), parte do ok-wpp.
// Por que existe: o hook do pedido de permissão passa a mandar a frase (`--acao`) e o comando separado (`--detalhe`).
// O `ok-wpp pedir --detalhe`: só com `--tipo permissao`, de 1 a 1000 caracteres, ação + detalhe em até 1500, gravado no
// campo `detalhe` do arquivo (sem ele, o campo não existe). O hashAcao cobre o detalhe quando ele existe (sem ele = o
// hash de antes); o verificar com o detalhe trocado, tirado ou acrescentado = «pedido adulterado».
// Isolamento: pastas temporárias (prefixo "t52-ok-"); wpp, espiar, porteiroVivo e dormir dublados; o CLI roda com HOME
// temporária, chave falsa no ambiente e o fetch bloqueado no preload. Nada de rede.
// Rodar: node --test "tests/ok-wpp-t52.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pastaTemp } from './lib/pasta-temp.cjs';
import * as okWpp from '../ok-wpp.mjs';
import { montarOkTg } from '../lib/ok-tg.mjs';
import { NUMERO_DONO, NUMERO_ROBO } from './lib/dados-whatsapp.mjs';

process.env.TZ ??= 'America/Sao_Paulo';

const { criarOkWpp } = okWpp;
const OK_WPP = fileURLToPath(new URL('../ok-wpp.mjs', import.meta.url));
const T0 = Date.parse('2026-12-11T15:00:00Z');
const SID = '11111111-2222-4333-8444-555555555555';
const PID = 4242;
const BOT = 700900800;
const DONO = 700100200;
const OFFSET = 500;
const ACAO = 'A aba quer rodar um comando no terminal: Lista a pasta';
const DET = 'ls -la "C:/tmp/t52" | head -1';
const segs = (t) => Math.floor(Date.parse(t) / 1000);
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function montar() {
  const raiz = pastaTemp('t52-ok-');
  const env = {
    SESSOES_WPP_DIR: path.join(raiz, 'estado'),
    CLAUDE_SESSIONS_DIR: path.join(raiz, 'sessions'),
    CLAUDE_PROJECTS_DIR: path.join(raiz, 'projects'),
    SESSOES_WPP_LOG: path.join(raiz, 'ok-wpp.log'),
    CLAUDE_CODE_SESSION_ID: SID,
  };
  for (const d of [env.SESSOES_WPP_DIR, env.CLAUDE_SESSIONS_DIR, env.CLAUDE_PROJECTS_DIR]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(env.SESSOES_WPP_DIR, 'estado.json'), JSON.stringify({ v: 1, trava: false, tg: { offset: OFFSET } }));
  const reg = { pid: PID, sessionId: SID, cwd: '/projetos', name: 'projetos', nameSource: 'derived', entrypoint: 'claude-desktop', messagingSocketPath: '/tmp/s.sock', status: 'idle', updatedAt: T0 };
  fs.writeFileSync(path.join(env.CLAUDE_SESSIONS_DIR, `${PID}.json`), JSON.stringify(reg));
  const h = { raiz, env, t: T0, enviados: [], tg: [], vivo: true };
  h.wpp = {
    async lerGrupo() { return []; },
    async enviarGrupo(texto) { h.enviados.push(texto); return { ok: true, providerMsgId: 'P1', messageId: 'U1' }; },
    async reagir() { return { ok: true }; },
    async membros() { return [NUMERO_DONO, NUMERO_ROBO]; },
  };
  h.tgOk = { async espiar() { return JSON.parse(JSON.stringify(h.tg)); }, botId: BOT, chatDono: DONO };
  h.ok = (extra = {}) => criarOkWpp({
    wpp: h.wpp, env: h.env, agora: () => h.t, tgOk: h.tgOk, porteiroVivo: () => h.vivo, dormir: async () => {},
    numeroDono: NUMERO_DONO, numeroRobo: NUMERO_ROBO, ...extra,
  });
  h.arquivo = (cod) => path.join(env.SESSOES_WPP_DIR, 'oks', `${cod}.json`);
  h.pedido = (cod) => JSON.parse(fs.readFileSync(h.arquivo(cod), 'utf8'));
  h.mexer = (cod, fn) => {
    const p = h.pedido(cod);
    fn(p);
    fs.writeFileSync(h.arquivo(cod), JSON.stringify(p, null, 2));
  };
  return h;
}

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
        date: segs(p.criadoEm) + 2, text: r.texto,
        reply_markup: { inline_keyboard: r.botoes.map((l) => l.map((b) => ({ text: b.texto, callback_data: b.dados, ...(b.estilo ? { style: b.estilo } : {}) }))) },
      },
    },
  };
}

test('T52 A5. pedir permissao com detalhe: o arquivo tem o detalhe (logo depois da acao) e o hashAcao cobre os 4 itens; sem detalhe = sem a chave e o hash de 3 itens', async () => {
  const h = montar();
  const r = await h.ok().pedir({ tipo: 'permissao', acao: ACAO, detalhe: DET, validadeMin: '9' });
  assert.equal(r.status, 'pedido', JSON.stringify(r));
  assert.deepEqual(h.enviados, [], 'nada no grupo do WhatsApp');
  const p = h.pedido(r.codigo);
  assert.equal(p.detalhe, DET);
  const chaves = Object.keys(p);
  assert.equal(chaves.indexOf('detalhe'), chaves.indexOf('acao') + 1);
  assert.equal(p.hashAcao, sha256(JSON.stringify(['permissao', ACAO, null, DET])));

  const s = await h.ok().pedir({ tipo: 'permissao', acao: ACAO, validadeMin: '9' });
  assert.equal(s.status, 'pedido', JSON.stringify(s));
  const ps = h.pedido(s.codigo);
  assert.ok(!Object.hasOwn(ps, 'detalhe'));
  assert.equal(ps.hashAcao, sha256(JSON.stringify(['permissao', ACAO, null])));
});

test('T52 A6. --detalhe: so na permissao, de 1 a 1000 caracteres, acao + detalhe em ate 1500; so espacos = pedido sem detalhe', async () => {
  const h = montar();
  const ok = h.ok();
  const invalidos = [
    ['tipo outro', { tipo: 'outro', acao: 'Fazer a coisa', detalhe: DET }, '--detalhe so no pedido de permissao'],
    ['1001 caracteres', { tipo: 'permissao', acao: ACAO, detalhe: 'x'.repeat(1001) }, 'detalhe tem que ter de 1 a 1000 caracteres'],
    ['acao 800 + detalhe 800', { tipo: 'permissao', acao: 'a'.repeat(800), detalhe: 'd'.repeat(800) }, 'acao e detalhe juntos passam de 1500 caracteres'],
  ];
  for (const [nome, args, motivo] of invalidos) {
    const r = await ok.pedir({ ...args, validadeMin: '9' });
    assert.deepEqual(r, { status: 'invalido', motivo }, nome);
  }
  assert.ok(!fs.existsSync(path.join(h.env.SESSOES_WPP_DIR, 'oks')) || fs.readdirSync(path.join(h.env.SESSOES_WPP_DIR, 'oks')).length === 0, 'invalido nao grava pedido');
  assert.deepEqual(h.enviados, []);

  const validos = [
    ['1000 caracteres', { acao: ACAO, detalhe: 'x'.repeat(1000) }],
    ['1000 pontos de codigo (2000 unidades UTF-16)', { acao: ACAO, detalhe: '😀'.repeat(1000) }],
    ['acao 700 + detalhe 800', { acao: 'a'.repeat(700), detalhe: 'd'.repeat(800) }],
  ];
  for (const [nome, args] of validos) {
    const r = await ok.pedir({ tipo: 'permissao', ...args, validadeMin: '9' });
    assert.equal(r.status, 'pedido', `${nome}: ${JSON.stringify(r)}`);
    assert.equal(h.pedido(r.codigo).detalhe, args.detalhe, nome);
  }
  const branco = await ok.pedir({ tipo: 'permissao', acao: ACAO, detalhe: '   ', validadeMin: '9' });
  assert.equal(branco.status, 'pedido');
  const pb = h.pedido(branco.codigo);
  assert.ok(!Object.hasOwn(pb, 'detalhe'));
  assert.equal(pb.hashAcao, sha256(JSON.stringify(['permissao', ACAO, null])));
  // detalhe so de espacos em outro tipo tambem e "sem detalhe" (nada a recusar)
  const crm = await ok.pedir({ tipo: 'crm', acao: 'Mover o deal', detalhe: '  ' });
  assert.equal(crm.status, 'pedido', JSON.stringify(crm));
  assert.ok(!Object.hasOwn(h.pedido(crm.codigo), 'detalhe'));
});

test('T52 A7. verificar: Sim conferido no pedido com detalhe = ok; detalhe trocado, apagado ou acrescentado no arquivo = pedido adulterado', async () => {
  const h = montar();
  const ok = h.ok();
  const { codigo } = await ok.pedir({ tipo: 'permissao', acao: ACAO, detalhe: DET, validadeMin: '10' });
  h.tg = [toque(h, codigo, 'sim')];
  const r = await ok.verificar(codigo);
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.equal(r.canal, 'telegram');
  assert.equal(h.pedido(codigo).status, 'usado');

  for (const [nome, comDetalhe, mexer] of [
    ['detalhe trocado', true, (p) => { p.detalhe = 'rm -rf "C:/tmp/t52"'; }],
    ['detalhe apagado', true, (p) => { delete p.detalhe; }],
    ['detalhe acrescentado', false, (p) => { p.detalhe = 'rm -rf "C:/tmp/t52"'; }],
  ]) {
    const novo = await ok.pedir({ tipo: 'permissao', acao: ACAO, ...(comDetalhe ? { detalhe: DET } : {}), validadeMin: '10' });
    assert.equal(novo.status, 'pedido', nome);
    h.mexer(novo.codigo, mexer);
    h.tg = [toque(h, novo.codigo, 'sim', 502)];
    const v = await ok.verificar(novo.codigo);
    assert.deepEqual([v.status, v.motivo], ['invalido', 'pedido adulterado'], nome);
    assert.equal(h.pedido(novo.codigo).status, 'pendente', `${nome}: nada decidido`);
  }
});

// O fetch bloqueado no processo filho: qualquer chamada vira erro e rastro no stderr
const STUB_SEM_REDE = [
  'globalThis.fetch = async () => {',
  "  process.stderr.write('REDE-TENTADA\\n');",
  "  throw new Error('sem rede no teste');",
  '};',
].join('\n');
const VAR_FALSA = 'CHAVE_FALSA_T52';
const VAR_ANTIGA = ['TELEGRAM_CLAUDE', '_PC_BOT_TOKEN'].join('');

test('T52 A8. CLI: pedir --tipo permissao --acao X --detalhe Y grava o detalhe; o uso cita --detalhe', async () => {
  const h = montar();
  const CHAVE = 'chave-falsa-t52-pedir';
  fs.writeFileSync(path.join(h.env.SESSOES_WPP_DIR, 'config.json'), JSON.stringify({
    telegram: { ligado: true, chatId: DONO, ok: { ligado: true }, varChave: VAR_FALSA },
  }));
  const home = path.join(h.raiz, 'home');
  fs.mkdirSync(home);
  const stub = path.join(h.raiz, 'stub-sem-rede.mjs');
  fs.writeFileSync(stub, STUB_SEM_REDE);
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !new RegExp(`^(${VAR_ANTIGA}|SESSOES_WPP_TELEGRAM_TOKEN)$`, 'i').test(k)));
  const env = { ...base, ...h.env, USERPROFILE: home, HOME: home, [VAR_FALSA]: CHAVE };
  const v = spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, OK_WPP, 'pedir', '--tipo', 'permissao', '--acao', ACAO, '--detalhe', DET, '--validade-min', '9'], { env, encoding: 'utf8', timeout: 20000 });
  assert.equal(v.status, 0, `${v.stdout} ${v.stderr}`);
  const r = JSON.parse(v.stdout.trim());
  assert.equal(r.status, 'pedido');
  assert.equal(r.telegram, true);
  assert.doesNotMatch(v.stderr, /REDE-TENTADA/);
  assert.ok(!`${v.stdout}${v.stderr}`.includes(CHAVE), 'a chave nunca sai');
  const p = h.pedido(r.codigo);
  assert.equal(p.detalhe, DET);
  assert.equal(p.hashAcao, sha256(JSON.stringify(['permissao', ACAO, null, DET])));
  const uso = spawnSync(process.execPath, [OK_WPP, 'xyz'], { env, encoding: 'utf8', timeout: 20000 });
  assert.equal(uso.status, 1);
  assert.match(uso.stdout, /--detalhe/);
});
