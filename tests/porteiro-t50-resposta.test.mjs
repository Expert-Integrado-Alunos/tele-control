// Testes da T50 (PLANO-TELEGRAM.md, "## T50", o resto do item 6 e o item 7; disparo D2b): o recado por ligacao de voz
// que chegou na aba guarda o desfecho por id em e.ligacoes, e o comando `recado-voz-resposta` le esse desfecho.
// - T50 R1: a aba respondeu o recado (o recado no transcript antes do finalTs do parou) = `respondeu` com o texto (o
//   final) e o respondidaEm (o finalTs); a resposta sai no Telegram como a de uma fala do Telegram.
// - T50 R2: a 1a resposta fica (outro parou, ou a mesma entrega considerada de novo, nao troca o texto).
// - T50 R3: o texto e o final cortado nos primeiros 6000 pontos de codigo; final que nao e texto = ''.
// - T50 X1: a entrega que falhou (o avisarProblema do pedido com `ligacao`) = `falhou` com o motivo = a frase que foi pro
//   Telegram, sem o cabecalho.
// - T50 X2: `falhou` que recebe a resposta vira `respondeu`; `respondeu` + um avisarProblema do mesmo pedido (o reforco
//   que nao entrou) fica `respondeu`.
// - T50 C1: a funcao pura respostaDaLigacao(estado, id), por tabela.
// - T50 C2: o comando por processo filho (as saidas, o uso, sem estado.json; nao cria nem altera arquivo).
// - T50 C3: o `--esperar` (relê a cada 1 s enquanto pendente ou desconhecido).
// Cada regra tem o par gemeo (dois casos que so diferem nela).
// Isolamento: o harness do tests/porteiro-t50.test.mjs (pastas temporarias via SESSOES_WPP_DIR, CLAUDE_SESSIONS_DIR,
// CLAUDE_PROJECTS_DIR e SESSOES_WPP_LOG; dubles de tg, wpp e mensageiro; relogio e `dormir` falsos; o par de chaves
// Ed25519 nasce aqui). O comando roda num processo filho com essas 4 variaveis na pasta temporaria (o molde do
// tests/recado-voz-cli.test.mjs). Nada de rede nem do ~/.claude real.
// Rodar: node --test --test-reporter=tap "tests/porteiro-t50-resposta.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { pastaTemp } from './lib/pasta-temp.cjs';
import * as modPorteiro from '../porteiro.mjs';
import { montarRecado } from '../mensageiro.mjs';
import { NUMERO_DONO } from './lib/dados-whatsapp.mjs';
import { CENTRAL_TESTE, RAIZES_TESTE } from './lib/dados-central.mjs';

const { criarPorteiro, FRASES } = modPorteiro;
const require = createRequire(import.meta.url);
const lib = require('../hooks/lib/sessoes-wpp.js');
const PORTEIRO = fileURLToPath(new URL('../porteiro.mjs', import.meta.url));

const SEG = 1000;
const MIN = 60 * SEG;
const T0 = Date.parse('2026-09-29T15:00:00Z'); // 12:00 em Brasilia
const iso = (ms) => new Date(ms).toISOString();
const DONO = 700100200;
const BOT = 700900800;
const NOME_CENTRAL = 'Central de sessões de teste';

// ---------- o pedido assinado, como a VPS faz (do tests/porteiro-t50.test.mjs) ----------

const PAR = crypto.generateKeyPairSync('ed25519');
const CHAVE_B64 = PAR.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const LIG_LIGADA = Object.freeze({ ligada: true, chavePublica: CHAVE_B64 });
const sha6 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 6);
const LIGACAO = 'lk-sala-t50r';
const TEXTO = 'TEXTO-T50R: ver se o relatório de vendas de ontem saiu e me dizer o total.';
const horaDoId = (ms) => iso(ms).slice(0, 19).replace(/\D/g, '');
const idDe = (quandoMs, turno = 1) => `${horaDoId(quandoMs - MIN)}-${sha6(LIGACAO)}-t${turno}`;
function pedido({ quandoMs, aba = 'Faro', texto = TEXTO, turno = 1 } = {}) {
  const p = { versao: 1, id: idDe(quandoMs, turno), ligacao: LIGACAO, turno, aba, texto, quando: iso(quandoMs), origem: 'ligacao', espera: 300 };
  const t = JSON.stringify([p.versao, p.id, p.ligacao, p.turno, p.aba, p.texto, p.quando, p.origem, p.espera]);
  p.assinatura = crypto.sign(null, Buffer.from(t, 'utf8'), PAR.privateKey).toString('base64');
  return p;
}

// ---------- harness (do tests/porteiro-t50.test.mjs) ----------

const tique = () => new Promise((ok) => setImmediate(ok));
async function bombear(p) {
  for (let i = 0; i < 100; i++) {
    const r = await p.passoEntrega();
    if (!r.emVoo && !r.fila) return;
    await tique();
  }
  throw new Error('bombear: a fila de entrega nao esvaziou');
}
function comBomba(cru) {
  return {
    ...cru,
    passoGrupo: async () => { await cru.passoGrupo(); await bombear(cru); },
    passoEventos: async () => { await cru.passoEventos(); await bombear(cru); },
  };
}
function randFixo() {
  let n = 0;
  return {
    getRandomValues(b) {
      for (let i = 0; i < b.length; i += 1) b[i] = (n * b.length + i) % 256;
      n += 1;
      return b;
    },
  };
}
function dubleTg(h) {
  const tg = { chamadas: [], lotes: [], enviadas: 0 };
  const gravar = (metodo, args) => { tg.chamadas.push({ metodo, args }); };
  tg.lerAtualizacoes = async (args) => {
    gravar('lerAtualizacoes', { ...args });
    if (tg.chamadas.length > 5000) throw new Error('duble: leitura demais (laco sem fim?)');
    const lote = tg.lotes.shift();
    if (lote === undefined) {
      h.t += (Number(args?.esperaS) || 0) * 1000;
      return [];
    }
    return lote;
  };
  tg.enviar = async (pedidoTg) => {
    gravar('enviar', [pedidoTg]);
    tg.enviadas += 1;
    return { ok: true, messageId: 900 + tg.enviadas, formato: 'rich' };
  };
  tg.editar = async (messageId, p) => { gravar('editar', [messageId, p]); return { ok: true }; };
  tg.editarBotoes = async (messageId, botoes) => { gravar('editarBotoes', [messageId, botoes]); return { ok: true }; };
  tg.apagar = async (messageId) => { gravar('apagar', [messageId]); return { ok: true }; };
  tg.responderToque = async (id, texto) => { gravar('responderToque', [id, texto]); return { ok: true }; };
  tg.baixar = async () => ({ ok: false, erro: 'sem rede no teste' });
  tg.quemSou = async () => { gravar('quemSou', []); return { ok: true, id: BOT, username: 'Teste_ControleBot' }; };
  tg.definirComandos = async (c) => { gravar('definirComandos', [c]); return { ok: true }; };
  tg.de = (metodo) => tg.chamadas.filter((c) => c.metodo === metodo);
  tg.envios = () => tg.de('enviar').map((c) => c.args[0]);
  tg.zerar = () => { tg.chamadas.length = 0; };
  return tg;
}

// `respostas` = o status do mensageiro por entrega, em ordem (acabou = 'enviado')
function montar({ respostas = [] } = {}) {
  const raiz = pastaTemp('porteiro-t50r-');
  const env = {
    SESSOES_WPP_DIR: path.join(raiz, 'estado'),
    CLAUDE_SESSIONS_DIR: path.join(raiz, 'sessions'),
    CLAUDE_PROJECTS_DIR: path.join(raiz, 'projects'),
    SESSOES_WPP_LOG: path.join(raiz, 'porteiro.log'),
  };
  for (const d of [env.SESSOES_WPP_DIR, env.CLAUDE_SESSIONS_DIR, env.CLAUDE_PROJECTS_DIR]) fs.mkdirSync(d, { recursive: true });
  const h = { raiz, env, t: T0, idle: 0, grupo: [], enviados: [], entregas: [], nReg: 0, respostas: [...respostas] };
  let seq = 0;
  h.wpp = {
    async lerGrupo(limit) { return h.grupo.slice(-limit); },
    async enviarGrupo(texto, opts) {
      h.enviados.push({ texto, opts });
      seq += 1;
      return { ok: true, providerMsgId: `P${seq}`, messageId: `U${seq}` };
    },
    async reagir() { return { ok: true }; },
    async editarGrupo() { return { ok: true }; },
  };
  h.mensageiro = {
    async entregar(p) {
      h.entregas.push(p);
      return { status: h.respostas.shift() ?? 'enviado', detalhe: '' };
    },
  };
  h.tg = dubleTg(h);
  h.opcoes = {
    wpp: h.wpp, numeroDono: NUMERO_DONO, mensageiro: h.mensageiro, ocioso: async () => h.idle, agora: () => h.t, env, abrirCentral: () => {},
    rand: randFixo(), central: CENTRAL_TESTE, raizesSessao: RAIZES_TESTE, tg: h.tg, identTg: { chatId: DONO, botId: BOT },
    dormir: async (ms) => { h.t += ms; }, ligacao: LIG_LIGADA,
  };
  h.cru = criarPorteiro(h.opcoes);
  h.p = comBomba(h.cru);
  h.t += 1000;
  mexer(h, (e) => { e.tg.offset = 0; });
  return h;
}

const arqDe = (h, sessionId) => path.join(h.env.CLAUDE_PROJECTS_DIR, 'c--projetos', `${sessionId}.jsonl`);
function aba(h, sessionId, titulo, name) {
  h.nReg += 1;
  const reg = { pid: process.pid, sessionId, cwd: 'c:\\projetos', entrypoint: 'claude-vscode', name: name ?? `projetos-${h.nReg}`, nameSource: 'derived', status: 'idle', updatedAt: h.t };
  fs.writeFileSync(path.join(h.env.CLAUDE_SESSIONS_DIR, `${100000 + h.nReg}.json`), JSON.stringify(reg));
  fs.mkdirSync(path.dirname(arqDe(h, sessionId)), { recursive: true });
  fs.appendFileSync(arqDe(h, sessionId), `${JSON.stringify({ type: 'custom-title', customTitle: titulo, sessionId: 'x' })}\n`);
}
const transcript = (h, sessionId, entradas) => fs.appendFileSync(arqDe(h, sessionId), entradas.map((x) => `${JSON.stringify(x)}\n`).join(''));
// O recado como chega no transcript da aba parada (o montarRecado de verdade; formato do tests/porteiro-telegram.test.mjs)
function peer(p, ts) {
  const texto = `Another Claude session sent a message (from repos-99):\n<cross-session-message from="repos-99">\n${montarRecado(p)}\n</cross-session-message>`;
  return { type: 'user', isMeta: true, origin: { kind: 'peer', from: 'repos-99' }, timestamp: ts, message: { role: 'user', content: texto } };
}
function parou(h, sessionId, o = {}) {
  return {
    v: 1, tipo: 'parou', at: iso(h.t), sessionId, pid: process.pid, nome: 'projetos-1', titulo: null, cwd: 'C:\\projetos',
    entrypoint: 'claude-vscode', final: 'Feito.', finalTs: iso(h.t), marcas: { decisao: false, fica: false, pergunta: false }, ...o,
  };
}
const evento = (h, ev) => lib.anexarEvento(h.env.SESSOES_WPP_DIR, ev);
const estadoArq = (h) => path.join(h.env.SESSOES_WPP_DIR, 'estado.json');
const estado = (h) => JSON.parse(fs.readFileSync(estadoArq(h), 'utf8'));
function mexer(h, fn) {
  const e = estado(h);
  fn(e);
  fs.writeFileSync(estadoArq(h), JSON.stringify(e));
}
const logs = (h) => {
  try { return fs.readFileSync(h.env.SESSOES_WPP_LOG, 'utf8').split('\n').filter(Boolean); } catch { return []; }
};
const lig = (h, id) => estado(h).ligacoes?.[id];
function tresAbas(h) {
  aba(h, 'S1', 'Faro');
  aba(h, 'S2', 'Outra');
  aba(h, 'C1', NOME_CENTRAL, CENTRAL_TESTE.nome);
}
// 1 recado da ligacao pra Faro dito 1 min antes de agora, tratado pelo porteiro ate a entrega -> o pedido assinado
async function umRecado(h) {
  const p = pedido({ quandoMs: h.t - MIN });
  evento(h, { v: 1, tipo: 'recado-voz', at: iso(h.t), pedido: p });
  await h.p.passoEventos();
  return p;
}
// O recado entregue entra no transcript da aba 1 s depois de agora; `abaPara` (padrao a mesma) para 1 min depois
async function abaResponde(h, entregue, o = {}, { abaPara = entregue.sessionId } = {}) {
  transcript(h, entregue.sessionId, [peer(entregue, iso(h.t + SEG))]);
  h.t += MIN;
  const ev = parou(h, abaPara, o);
  evento(h, ev);
  await h.p.passoEventos();
  return ev;
}
// A frase do porteiro sem a linha do cabecalho (o que vai pro chamado da aba no Telegram)
function semCab(frase) {
  const i = frase.indexOf('\n');
  assert.ok(i > 0, `frase sem cabecalho: ${frase}`);
  return frase.slice(i + 1);
}
// O final da aba com a linha de citacao (a conferencia passa; sem reforco)
const FINAL = '> Ligação do dono (11:59): «ver se o relatório de vendas de ontem saiu»\nSaiu. O total de ontem foi R$ 12.300.';

// ---------- T50 R1: respondeu ----------

test('T50 R1. a aba respondeu o recado da ligacao (o recado no transcript antes do finalTs do parou): ligacoes[id] vira respondeu com texto = o final e respondidaEm = o finalTs (o resto fica, sem motivo) e a resposta sai no Telegram como a de uma fala do Telegram (chamado resposta, mensagem no chat), nada no grupo; gemeos: o parou de OUTRA aba e o da mesma aba com finalTs anterior ao recado deixam entregue', async () => {
  const h = montar();
  tresAbas(h);
  const p = await umRecado(h);
  const antes = lig(h, p.id);
  assert.equal(antes.estado, 'entregue');
  const ev = await abaResponde(h, h.entregas[0], { final: FINAL });
  assert.deepEqual(lig(h, p.id), { ...antes, estado: 'respondeu', texto: FINAL, respondidaEm: ev.finalTs });
  const c = estado(h).tg.chamados.S1;
  assert.equal(c.versao.estado, 'resposta', 'o chamado da aba com a resposta');
  assert.equal(c.versao.final, FINAL);
  h.tg.zerar();
  await h.p.esperarTelegram(15000);
  const envios = h.tg.envios();
  assert.equal(envios.length, 1, JSON.stringify(envios));
  assert.ok(JSON.stringify(envios[0]).includes('O total de ontem foi R$ 12.300.'), JSON.stringify(envios[0]));
  assert.deepEqual(h.enviados, [], 'nada no grupo');
  assert.equal(logs(h).filter((l) => l.includes(`recado-voz ${p.id}: respondeu`)).length, 1);
  assert.equal(logs(h).filter((l) => l.includes('O total de ontem')).length, 0, 'o log nunca leva o texto');

  // gemeos
  const g = montar();
  tresAbas(g);
  const q = await umRecado(g);
  const entregueAntes = lig(g, q.id);
  // o parou de OUTRA aba (S2), com o recado no transcript da S1 antes do finalTs dele
  await abaResponde(g, g.entregas[0], { final: FINAL }, { abaPara: 'S2' });
  assert.deepEqual(lig(g, q.id), entregueAntes, 'o parou de outra aba nao responde');
  // o parou da S1 com o finalTs ANTES do recado (o recado entrou 1 s depois do agora de antes)
  const recadoTs = g.t - MIN + SEG;
  g.t += SEG;
  evento(g, parou(g, 'S1', { final: FINAL, finalTs: iso(recadoTs - SEG) }));
  await g.p.passoEventos();
  assert.deepEqual(lig(g, q.id), entregueAntes, 'a vez que terminou antes do recado nao responde');
  // e o parou seguinte da S1 (depois do recado) responde
  g.t += MIN;
  const ev2 = parou(g, 'S1', { final: FINAL });
  evento(g, ev2);
  await g.p.passoEventos();
  assert.deepEqual(lig(g, q.id), { ...entregueAntes, estado: 'respondeu', texto: FINAL, respondidaEm: ev2.finalTs });
});

// ---------- T50 R2: a 1a resposta fica ----------

test('T50 R2. a 1a resposta fica: um 2o parou da mesma aba com outro final nao troca o texto nem o respondidaEm, nem quando a mesma entrega e considerada de novo (respondida false); gemeo: a entrada que nao esta em respondeu (entregue) recebe o final dessa vez', async () => {
  const h = montar();
  tresAbas(h);
  const p = await umRecado(h);
  const ev1 = await abaResponde(h, h.entregas[0], { final: FINAL });
  const primeira = lig(h, p.id);
  assert.equal(primeira.estado, 'respondeu');
  assert.equal(primeira.texto, FINAL);
  h.t += MIN;
  evento(h, parou(h, 'S1', { final: 'Outro final.' }));
  await h.p.passoEventos();
  assert.deepEqual(lig(h, p.id), primeira, 'o 2o parou nao troca');
  // a mesma entrega considerada de novo (a do pedido com esta ligacao volta a esperar resposta)
  const idEntrega = `lg-${p.id}`;
  mexer(h, (e) => { e.entregas[idEntrega].respondida = false; });
  h.t += MIN;
  evento(h, parou(h, 'S1', { final: 'Terceiro final.' }));
  await h.p.passoEventos();
  assert.equal(estado(h).entregas[idEntrega].respondida, true, 'a entrega foi respondida de novo');
  assert.deepEqual(lig(h, p.id), primeira, 'respondeu nunca e trocado');
  assert.equal(primeira.respondidaEm, ev1.finalTs);
  // gemeo: a mesma cena com a entrada em entregue
  mexer(h, (e) => {
    e.entregas[idEntrega].respondida = false;
    const x = e.ligacoes[p.id];
    x.estado = 'entregue';
    delete x.texto;
    delete x.respondidaEm;
  });
  h.t += MIN;
  const ev4 = parou(h, 'S1', { final: 'Quarto final.' });
  evento(h, ev4);
  await h.p.passoEventos();
  const x = lig(h, p.id);
  assert.deepEqual({ estado: x.estado, texto: x.texto, respondidaEm: x.respondidaEm }, { estado: 'respondeu', texto: 'Quarto final.', respondidaEm: ev4.finalTs });
});

// ---------- T50 R3: o texto ----------

test('T50 R3. o texto: final com 6001 pontos de codigo = os primeiros 6000 (emoji conta 1); gemeo: 6000 exatos fica inteiro; final que nao e texto (null, numero, objeto, ausente) = texto vazio; gemeo: texto vazio fica vazio', async () => {
  const BASE = `${'😀'.repeat(3000)}${'b'.repeat(3000)}`; // 6000 pontos de codigo, 9000 unidades UTF-16
  assert.equal(Array.from(BASE).length, 6000);
  const CASOS = [
    ['6001 pontos de codigo', `${BASE}Z`, BASE],
    ['6000 exatos', BASE, BASE],
    ['null', null, ''],
    ['numero', 42, ''],
    ['objeto', { texto: 'x' }, ''],
    ['ausente', undefined, ''],
    ['vazio', '', ''],
  ];
  for (const [nome, final, esperado] of CASOS) {
    const h = montar();
    tresAbas(h);
    const p = await umRecado(h);
    const ev = await abaResponde(h, h.entregas[0], { final });
    if (final === undefined) assert.equal('final' in JSON.parse(JSON.stringify(ev)), false);
    const x = lig(h, p.id);
    assert.equal(x.estado, 'respondeu', nome);
    assert.equal(x.texto, esperado, nome);
    assert.equal(x.respondidaEm, ev.finalTs, nome);
  }
});

// ---------- T50 X1: falhou ----------

test('T50 X1. a entrega do recado da ligacao falhou (o mensageiro nao achou a aba e nao ha reabertura): ligacoes[id] vira falhou com o motivo = a frase que foi pro chamado da aba no Telegram (sem o cabecalho), o resto fica; gemeo: o mensageiro enviado = entregue, sem motivo', async () => {
  const h = montar({ respostas: ['nao_achei'] });
  tresAbas(h);
  const p = await umRecado(h);
  assert.equal(h.entregas.length, 1);
  const x = lig(h, p.id);
  const frase = semCab(FRASES.naoAchei('Faro'));
  assert.deepEqual(
    { estado: x.estado, motivo: x.motivo, aba: x.aba, titulo: x.titulo, sessionId: x.sessionId, quando: x.quando },
    { estado: 'falhou', motivo: frase, aba: 'Faro', titulo: 'Faro', sessionId: 'S1', quando: p.quando },
  );
  const c = estado(h).tg.chamados.S1;
  assert.equal(c.versao.estado, 'problema', 'a frase segue pro Telegram');
  assert.equal(c.versao.frase, x.motivo, 'o motivo = a frase do Telegram');
  assert.deepEqual(h.enviados, [], 'nada no grupo');
  // gemeo
  const g = montar({ respostas: ['enviado'] });
  tresAbas(g);
  const q = await umRecado(g);
  const y = lig(g, q.id);
  assert.equal(y.estado, 'entregue');
  assert.equal('motivo' in y, false);
});

// ---------- T50 X2: falhou -> respondeu; respondeu nao volta ----------

test('T50 X2a. falhou que recebe a resposta vira respondeu, com o texto e o respondidaEm, e o motivo sai; gemeo: o parou de outra aba deixa falhou com o motivo', async () => {
  for (const [abaPara, vira] of [['S1', true], ['S2', false]]) {
    const h = montar();
    tresAbas(h);
    const p = await umRecado(h);
    mexer(h, (e) => { Object.assign(e.ligacoes[p.id], { estado: 'falhou', motivo: 'Motivo de teste.' }); });
    const antes = lig(h, p.id);
    const ev = await abaResponde(h, h.entregas[0], { final: FINAL }, { abaPara });
    const x = lig(h, p.id);
    if (vira) {
      const { motivo, ...resto } = antes;
      assert.equal(motivo, 'Motivo de teste.');
      assert.deepEqual(x, { ...resto, estado: 'respondeu', texto: FINAL, respondidaEm: ev.finalTs });
    } else {
      assert.deepEqual(x, antes, abaPara);
    }
  }
});

test('T50 X2b. respondeu + um avisarProblema do mesmo pedido (a aba respondeu sem a linha de citacao e o reforco nao entrou) fica respondeu, com o 1o texto; gemeo: a mesma cena com a entrada em entregue vira falhou com a frase do reforco', async () => {
  const SEM_LINHA = 'Saiu. O total de ontem foi R$ 12.300.';
  for (const comResposta of [true, false]) {
    const h = montar({ respostas: ['enviado', 'nao_achei'] }); // a entrega sai; o reforco nao entra
    tresAbas(h);
    const p = await umRecado(h);
    const entregue = h.entregas[0];
    transcript(h, 'S1', [peer(entregue, iso(h.t + SEG))]);
    h.t += MIN;
    const ev = parou(h, 'S1', { final: SEM_LINHA });
    evento(h, ev);
    await h.cru.passoEventos(); // sem bombear: o reforco fica na fila
    assert.equal(estado(h).filaEntrega.filter((q) => q.tipo === 'reforco').length, 1, 'o reforco na fila');
    const respondida = lig(h, p.id);
    assert.deepEqual({ estado: respondida.estado, texto: respondida.texto }, { estado: 'respondeu', texto: SEM_LINHA });
    if (!comResposta) {
      mexer(h, (e) => {
        const x = e.ligacoes[p.id];
        x.estado = 'entregue';
        delete x.texto;
        delete x.respondidaEm;
      });
    }
    await bombear(h.cru);
    assert.equal(h.entregas.length, 2, 'o reforco saiu pro mensageiro');
    assert.equal(h.entregas[1].reforco, true);
    assert.equal(h.entregas[1].ligacao, p.id, 'o reforco leva a ligacao do pedido');
    const frase = semCab(FRASES.naoMostrou('Faro', entregue.hora));
    assert.equal(estado(h).tg.chamados.S1.versao.frase, frase, 'a frase do reforco foi pro Telegram');
    const x = lig(h, p.id);
    if (comResposta) {
      assert.deepEqual(x, respondida, 'respondeu nao volta pra falhou');
    } else {
      assert.deepEqual({ estado: x.estado, motivo: x.motivo }, { estado: 'falhou', motivo: frase });
    }
  }
});

// ---------- T50 C1: respostaDaLigacao ----------

const ID = '20261207095800-abc123-t1';
const BASE_LG = Object.freeze({ at: '2026-12-07T10:00:00.000Z', quando: '2026-12-07T09:59:00.000Z', aba: 'faro' });

test('T50 C1. respostaDaLigacao(estado, id), por tabela: na_fila e entregue = pendente com a fase e a aba (o titulo; sem titulo, vazio ou torto = a aba falada), exit 2; respondeu = texto, aba e respondidaEm, exit 0; falhou e aba_nao_encontrada = o motivo (ausente = vazio), exit 3; sem a entrada, entrada torta, estado desconhecido e estado nulo = desconhecido, exit 2', () => {
  const resp = modPorteiro.respostaDaLigacao;
  assert.equal(typeof resp, 'function', 'respostaDaLigacao exportada');
  const com = (x) => ({ ligacoes: { [ID]: x } });
  const CASOS = [
    ['na_fila com titulo', { ...BASE_LG, estado: 'na_fila', sessionId: 'S1', titulo: 'Faro' }, { estado: 'pendente', fase: 'na_fila', aba: 'Faro' }, 2],
    ['entregue com titulo', { ...BASE_LG, estado: 'entregue', sessionId: 'S1', titulo: 'Faro', entregueEm: '2026-12-07T10:00:05.000Z' }, { estado: 'pendente', fase: 'entregue', aba: 'Faro' }, 2],
    ['entregue sem titulo', { ...BASE_LG, estado: 'entregue', sessionId: 'S1' }, { estado: 'pendente', fase: 'entregue', aba: 'faro' }, 2],
    ['entregue com titulo null', { ...BASE_LG, estado: 'entregue', titulo: null }, { estado: 'pendente', fase: 'entregue', aba: 'faro' }, 2],
    ['entregue com titulo vazio', { ...BASE_LG, estado: 'entregue', titulo: '' }, { estado: 'pendente', fase: 'entregue', aba: 'faro' }, 2],
    ['entregue com titulo numero', { ...BASE_LG, estado: 'entregue', titulo: 7 }, { estado: 'pendente', fase: 'entregue', aba: 'faro' }, 2],
    ['respondeu', { ...BASE_LG, estado: 'respondeu', titulo: 'Faro', texto: 'O total foi 10.', respondidaEm: '2026-12-07T10:02:00.000Z' },
      { estado: 'respondeu', texto: 'O total foi 10.', aba: 'Faro', respondidaEm: '2026-12-07T10:02:00.000Z' }, 0],
    ['respondeu sem titulo', { ...BASE_LG, estado: 'respondeu', texto: '', respondidaEm: '2026-12-07T10:02:00.000Z' },
      { estado: 'respondeu', texto: '', aba: 'faro', respondidaEm: '2026-12-07T10:02:00.000Z' }, 0],
    ['respondeu sem texto nem respondidaEm', { ...BASE_LG, estado: 'respondeu', titulo: 'Faro' }, { estado: 'respondeu', texto: '', aba: 'Faro', respondidaEm: '' }, 0],
    ['falhou', { ...BASE_LG, estado: 'falhou', titulo: 'Faro', motivo: 'O Telegram do controle está desligado.' }, { estado: 'falhou', motivo: 'O Telegram do controle está desligado.' }, 3],
    ['falhou sem motivo', { ...BASE_LG, estado: 'falhou' }, { estado: 'falhou', motivo: '' }, 3],
    ['aba_nao_encontrada', { ...BASE_LG, estado: 'aba_nao_encontrada', motivo: 'Não achei a aba «faro» aberta no PC. Abertas: Outra.' },
      { estado: 'aba_nao_encontrada', motivo: 'Não achei a aba «faro» aberta no PC. Abertas: Outra.' }, 3],
    ['aba_nao_encontrada sem motivo', { ...BASE_LG, estado: 'aba_nao_encontrada' }, { estado: 'aba_nao_encontrada', motivo: '' }, 3],
    ['estado desconhecido', { ...BASE_LG, estado: 'pensando' }, { estado: 'desconhecido' }, 2],
    ['sem estado', { ...BASE_LG }, { estado: 'desconhecido' }, 2],
    ['entrada texto', 'respondeu', { estado: 'desconhecido' }, 2],
    ['entrada null', null, { estado: 'desconhecido' }, 2],
    ['entrada lista', [{ estado: 'respondeu' }], { estado: 'desconhecido' }, 2],
  ];
  for (const [nome, entrada, saida, exit] of CASOS) {
    const r = resp(com(entrada), ID);
    assert.equal(JSON.stringify(r), JSON.stringify({ saida, exit }), nome); // a ordem das chaves e a da linha do comando
  }
  // sem a entrada: estado nulo, sem ligacoes, ligacoes torto, outro id, chave herdada
  const VAZIOS = [null, undefined, 'x', [], {}, { ligacoes: null }, { ligacoes: [] }, { ligacoes: 'x' }, { ligacoes: {} },
    { ligacoes: { '20261207095800-abc123-t2': { ...BASE_LG, estado: 'respondeu', texto: 'outro' } } }];
  for (const e of VAZIOS) assert.deepEqual(resp(e, ID), { saida: { estado: 'desconhecido' }, exit: 2 }, JSON.stringify(e));
  for (const k of ['__proto__', 'constructor', 'toString']) assert.deepEqual(resp({ ligacoes: {} }, k), { saida: { estado: 'desconhecido' }, exit: 2 }, k);
});

// ---------- T50 C2 e C3: o comando ----------

const ID_R = '20261207095800-abc123-t1';
const ID_P = '20261207095800-abc123-t2';
const LG_R = { ...BASE_LG, sessionId: 'S1', titulo: 'Faro', estado: 'respondeu', entregueEm: '2026-12-07T10:00:05.000Z', texto: 'Saiu. O total foi R$ 12.300.', respondidaEm: '2026-12-07T10:02:00.000Z' };
const LG_P = { ...BASE_LG, sessionId: 'S1', titulo: 'Faro', estado: 'entregue', entregueEm: '2026-12-07T10:00:05.000Z' };
const SAIDA_R = { estado: 'respondeu', texto: LG_R.texto, aba: 'Faro', respondidaEm: LG_R.respondidaEm };
const SAIDA_P = { estado: 'pendente', fase: 'entregue', aba: 'Faro' };
const linhaJson = (o) => `${JSON.stringify(o)}\n`;

// Uma instalacao de teste, como a do tests/recado-voz-cli.test.mjs: a pasta de estado (com o estado.json, se `ligacoes`
// nao for null), o log e as pastas de sessao, todas na pasta temporaria.
function instalacao(ligacoes = null) {
  const raiz = pastaTemp('recado-voz-resposta-');
  const env = {
    ...process.env,
    SESSOES_WPP_DIR: path.join(raiz, 'estado'),
    SESSOES_WPP_LOG: path.join(raiz, 'porteiro.log'),
    CLAUDE_SESSIONS_DIR: path.join(raiz, 'sessions'),
    CLAUDE_PROJECTS_DIR: path.join(raiz, 'projects'),
  };
  delete env.SESSOES_WPP_ENSAIO;
  fs.mkdirSync(env.SESSOES_WPP_DIR, { recursive: true });
  const estadoJson = path.join(env.SESSOES_WPP_DIR, 'estado.json');
  const gravar = (lgs) => fs.writeFileSync(estadoJson, JSON.stringify({ v: 1, offsetEventos: 0, ligacoes: lgs }));
  if (ligacoes !== null) gravar(ligacoes);
  const rodar = (args) => spawnSync(process.execPath, [PORTEIRO, 'recado-voz-resposta', ...args], { env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  const rodarAsync = (args) => new Promise((ok) => {
    const t0 = Date.now();
    const c = spawn(process.execPath, [PORTEIRO, 'recado-voz-resposta', ...args], { env, windowsHide: true });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => ok({ code, out, err, ms: Date.now() - t0 }));
  });
  return { raiz, env, estadoJson, gravar, rodar, rodarAsync };
}
// Todos os arquivos e pastas debaixo da raiz, com o conteudo
function retrato(raiz) {
  const out = {};
  const andar = (d) => {
    for (const n of fs.readdirSync(d).sort()) {
      const f = path.join(d, n);
      const rel = path.relative(raiz, f).replace(/\\/g, '/');
      if (fs.statSync(f).isDirectory()) {
        out[`${rel}/`] = null;
        andar(f);
      } else {
        out[rel] = fs.readFileSync(f).toString('base64');
      }
    }
  };
  andar(raiz);
  return out;
}

test('T50 C2. o comando recado-voz-resposta por processo filho: respondeu = exit 0 e 1 linha JSON com o texto; pendente = exit 2; id que nao existe, estado.json torto e sem estado.json = desconhecido, exit 2; --id ausente, sem valor ou fora do formato, --esperar 121, abc, -1, 1.5 ou sem valor = uso, exit 1; gemeos: --esperar 0 e 120 valem; o comando nao cria nem altera arquivo nenhum (nem o log)', () => {
  const h = instalacao({ [ID_R]: LG_R, [ID_P]: LG_P });
  const antes = retrato(h.raiz);
  const CASOS = [
    // [args, saida, exit]
    [['--id', ID_R], SAIDA_R, 0],
    [['--id', ID_P], SAIDA_P, 2],
    [['--id', '20261207095800-abc123-t9'], { estado: 'desconhecido' }, 2],
    [['--id', ID_R, '--esperar', '0'], SAIDA_R, 0],
    [['--id', ID_R, '--esperar', '120'], SAIDA_R, 0],
    [['--id', ID_P, '--esperar', '0'], SAIDA_P, 2],
    [['--esperar', '120', '--id', ID_R], SAIDA_R, 0],
    [[], { estado: 'recusado', motivo: 'uso' }, 1],
    [['--id'], { estado: 'recusado', motivo: 'uso' }, 1],
    [['--id', '--esperar', '5'], { estado: 'recusado', motivo: 'uso' }, 1],
    [['--id', 'nao-e-id'], { estado: 'recusado', motivo: 'uso' }, 1],
    [['--id', `${ID_R}x`], { estado: 'recusado', motivo: 'uso' }, 1],
    [['--id', ID_R, '--esperar', '121'], { estado: 'recusado', motivo: 'uso' }, 1],
    [['--id', ID_R, '--esperar', 'abc'], { estado: 'recusado', motivo: 'uso' }, 1],
    [['--id', ID_R, '--esperar', '-1'], { estado: 'recusado', motivo: 'uso' }, 1],
    [['--id', ID_R, '--esperar', '1.5'], { estado: 'recusado', motivo: 'uso' }, 1],
    [['--id', ID_R, '--esperar'], { estado: 'recusado', motivo: 'uso' }, 1],
  ];
  for (const [args, saida, exit] of CASOS) {
    const r = h.rodar(args);
    const nome = JSON.stringify(args);
    assert.equal(r.status, exit, `${nome}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, linhaJson(saida), nome);
    assert.equal(r.stderr, '', nome);
  }
  assert.deepEqual(retrato(h.raiz), antes, 'nenhum arquivo criado nem alterado');
  assert.equal(fs.existsSync(h.env.SESSOES_WPP_LOG), false, 'sem log');
  // sem estado.json e com ele torto
  for (const [nome, preparar] of [['sem estado.json', () => {}], ['estado.json torto', (x) => fs.writeFileSync(x.estadoJson, '{"ligacoes": {')],
    ['estado.json lista', (x) => fs.writeFileSync(x.estadoJson, '[1,2]')]]) {
    const x = instalacao();
    preparar(x);
    const foto = retrato(x.raiz);
    const r = x.rodar(['--id', ID_R]);
    assert.equal(r.status, 2, `${nome}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, linhaJson({ estado: 'desconhecido' }), nome);
    assert.deepEqual(retrato(x.raiz), foto, `${nome}: nada criado`);
  }
  // o texto de uso do porteiro cita o comando
  const u = spawnSync(process.execPath, [PORTEIRO], { env: h.env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.match(u.stdout, /node porteiro\.mjs recado-voz-resposta --id <id do pedido> \[--esperar <segundos, 0 a 120>\]/);
});

test('T50 C3. --esperar: pendente que vira respondeu ~1,5 s depois (o arquivo regravado) sai respondeu, exit 0, em menos de 7 s; o mesmo com o estado.json nascendo depois (desconhecido) sai respondeu; gemeos: --esperar 2 sem mudanca sai pendente depois de pelo menos 2 s e antes de 6 s; falhou com --esperar 10 sai na hora (nao espera)', async () => {
  const vira = instalacao({ [ID_R]: LG_P });
  const nasce = instalacao();
  const fica = instalacao({ [ID_R]: LG_P });
  const falhou = instalacao({ [ID_R]: { ...BASE_LG, estado: 'falhou', motivo: 'O Telegram do controle está desligado.' } });
  const pVira = vira.rodarAsync(['--id', ID_R, '--esperar', '10']);
  const pNasce = nasce.rodarAsync(['--id', ID_R, '--esperar', '10']);
  const pFica = fica.rodarAsync(['--id', ID_R, '--esperar', '2']);
  const pFalhou = falhou.rodarAsync(['--id', ID_R, '--esperar', '10']);
  setTimeout(() => {
    vira.gravar({ [ID_R]: LG_R });
    nasce.gravar({ [ID_R]: LG_R });
  }, 1500);
  const [rVira, rNasce, rFica, rFalhou] = await Promise.all([pVira, pNasce, pFica, pFalhou]);
  for (const [nome, r] of [['pendente -> respondeu', rVira], ['desconhecido -> respondeu', rNasce]]) {
    assert.equal(r.code, 0, `${nome}: ${r.out}${r.err}`);
    assert.equal(r.out, linhaJson(SAIDA_R), nome);
    assert.ok(r.ms >= 1500 && r.ms < 7000, `${nome}: ${r.ms} ms`);
  }
  assert.equal(rFica.code, 2, rFica.out + rFica.err);
  assert.equal(rFica.out, linhaJson(SAIDA_P));
  assert.ok(rFica.ms >= 2000 && rFica.ms < 6000, `pendente: ${rFica.ms} ms`);
  assert.equal(rFalhou.code, 3, rFalhou.out + rFalhou.err);
  assert.equal(rFalhou.out, linhaJson({ estado: 'falhou', motivo: 'O Telegram do controle está desligado.' }));
  assert.ok(rFalhou.ms < 6000, `falhou: ${rFalhou.ms} ms`);
});
