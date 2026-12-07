// Testes da T50 (PLANO-TELEGRAM.md, "## T50", item 4 e o comeco do 6; disparo D2a): o porteiro trata o evento
// `recado-voz` (o recado por ligacao de voz que o comando `recado-voz` gravou no eventos.jsonl). O evento e so
// transporte: o pedido e conferido DE NOVO (qualquer processo do PC escreve no eventos.jsonl); o repetido (o carteiro da
// VPS reenvia o mesmo id) nunca entrega 2 vezes; travado, Telegram desligado e mais de 24 h = `falhou`; a aba casa entre
// as sessoes vivas sem a central (nenhuma ou mais de uma = `aba_nao_encontrada`, nada no Telegram nem no grupo); 1 aba =
// o pedido na fila de entrega pelo caminho das falas do Telegram (`na_fila`) e a entrega marca `entregue`.
// - T50 A: o caminho feliz (o pedido na fila, o estado na_fila -> entregue, o log sem o texto).
// - T50 B: o repetido (o mesmo evento, o mesmo id com outro texto) entrega 1 vez; outro id entrega.
// - T50 C: conferido de novo, por tabela (outra chave, texto trocado, id incoerente, chave a mais); a ligacao desligada.
// - T50 D: a aba: nao achou (com a lista das abertas), mais de uma, a central fica fora; o comeco do nome casa.
// - T50 E: o atraso (a nota acima de 3 min; mais de 24 h = falhou).
// - T50 F: as travas (o controle travado, o Telegram desligado) e a ordem delas.
// - T50 G: o estado (estado antigo sem a chave, a faxina de 24 h e do formato, o teto de 200).
// - T50 H: pelo fonte, o rodar passa o bloco ligacao do config.json ao criarPorteiro.
// Cada regra tem o par gemeo (dois casos que so diferem nela).
// Isolamento: como o tests/porteiro-t43.test.mjs (pastas temporarias via SESSOES_WPP_DIR, CLAUDE_SESSIONS_DIR,
// CLAUDE_PROJECTS_DIR e SESSOES_WPP_LOG; dubles de tg, wpp e mensageiro; relogio e `dormir` falsos). O par de chaves
// Ed25519 nasce aqui (nenhuma chave real) e o evento e gravado direto no eventos.jsonl (sem a CLI).
// Rodar: node --test --test-reporter=tap "tests/porteiro-t50.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { pastaTemp } from './lib/pasta-temp.cjs';
import { criarPorteiro } from '../porteiro.mjs';
import { NUMERO_DONO } from './lib/dados-whatsapp.mjs';
import { CENTRAL_TESTE, RAIZES_TESTE } from './lib/dados-central.mjs';

const require = createRequire(import.meta.url);
const lib = require('../hooks/lib/sessoes-wpp.js');
const PORTEIRO = fileURLToPath(new URL('../porteiro.mjs', import.meta.url));

const SEG = 1000;
const MIN = 60 * SEG;
const HORA = 60 * MIN;
const T0 = Date.parse('2026-09-29T15:00:00Z'); // 12:00 em Brasilia
const iso = (ms) => new Date(ms).toISOString();
const DONO = 700100200;
const BOT = 700900800;
const NOME_CENTRAL = 'Central de sessões de teste'; // o titulo da central do CENTRAL_TESTE (com acento: o normalizar casa)

// ---------- o pedido assinado, como a VPS faz ----------

const PAR = crypto.generateKeyPairSync('ed25519');
const CHAVE_B64 = PAR.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const OUTRA_PRIVADA = crypto.generateKeyPairSync('ed25519').privateKey;
const LIG_LIGADA = Object.freeze({ ligada: true, chavePublica: CHAVE_B64 });
const sha6 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 6);
const LIGACAO = 'lk-sala-t50';
const TEXTO = 'TEXTO-T50: ver se o relatório de vendas de ontem saiu e me dizer o total.';
const horaDoId = (ms) => iso(ms).slice(0, 19).replace(/\D/g, ''); // AAAAMMDDHHMMSS (UTC)
const idDe = (quandoMs, turno = 1, ligacao = LIGACAO) => `${horaDoId(quandoMs - MIN)}-${sha6(ligacao)}-t${turno}`;
function assinar(p, privada) {
  const t = JSON.stringify([p.versao, p.id, p.ligacao, p.turno, p.aba, p.texto, p.quando, p.origem, p.espera]);
  return crypto.sign(null, Buffer.from(t, 'utf8'), privada).toString('base64');
}
// O pedido valido: `quandoMs` = a hora da fala; o id sai da ligacao, do turno e do inicio da ligacao (1 min antes da
// fala), salvo `id`; `privada` = quem assina; `depois` = o que muda DEPOIS de assinar.
function pedido({ quandoMs, aba = 'Faro', texto = TEXTO, turno = 1, id = null, privada = PAR.privateKey } = {}, depois = {}) {
  const p = {
    versao: 1, id: id ?? idDe(quandoMs, turno), ligacao: LIGACAO, turno, aba, texto, quando: iso(quandoMs), origem: 'ligacao', espera: 300,
  };
  p.assinatura = assinar(p, privada);
  return { ...p, ...depois };
}

// ---------- harness (do tests/porteiro-t43.test.mjs) ----------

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

// `ligacao` = a opcao do criarPorteiro ('ausente' = sem o campo); `semTg` = o porteiro sem o Telegram; `central` = a
// central do config.
function montar({ ligacao = LIG_LIGADA, semTg = false, central = CENTRAL_TESTE } = {}) {
  const raiz = pastaTemp('porteiro-t50-');
  const env = {
    SESSOES_WPP_DIR: path.join(raiz, 'estado'),
    CLAUDE_SESSIONS_DIR: path.join(raiz, 'sessions'),
    CLAUDE_PROJECTS_DIR: path.join(raiz, 'projects'),
    SESSOES_WPP_LOG: path.join(raiz, 'porteiro.log'),
  };
  for (const d of [env.SESSOES_WPP_DIR, env.CLAUDE_SESSIONS_DIR, env.CLAUDE_PROJECTS_DIR]) fs.mkdirSync(d, { recursive: true });
  const h = { raiz, env, t: T0, idle: 0, grupo: [], enviados: [], entregas: [], nReg: 0 };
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
      return { status: 'enviado', detalhe: '' };
    },
  };
  h.tg = dubleTg(h);
  h.opcoes = {
    wpp: h.wpp, numeroDono: NUMERO_DONO, mensageiro: h.mensageiro, ocioso: async () => h.idle, agora: () => h.t, env, abrirCentral: () => {},
    rand: randFixo(), central, raizesSessao: RAIZES_TESTE, tg: semTg ? null : h.tg, identTg: semTg ? null : { chatId: DONO, botId: BOT },
    dormir: async (ms) => { h.t += ms; },
  };
  if (ligacao !== 'ausente') h.opcoes.ligacao = ligacao;
  h.cru = criarPorteiro(h.opcoes);
  h.p = comBomba(h.cru);
  h.t += 1000;
  if (!semTg) ligarTg(h);
  return h;
}

function aba(h, sessionId, titulo, name) {
  h.nReg += 1;
  const reg = { pid: process.pid, sessionId, cwd: 'c:\\projetos', entrypoint: 'claude-vscode', name: name ?? `projetos-${h.nReg}`, nameSource: 'derived', status: 'idle', updatedAt: h.t };
  fs.writeFileSync(path.join(h.env.CLAUDE_SESSIONS_DIR, `${100000 + h.nReg}.json`), JSON.stringify(reg));
  const arq = path.join(h.env.CLAUDE_PROJECTS_DIR, 'c--projetos', `${sessionId}.jsonl`);
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  fs.appendFileSync(arq, `${JSON.stringify({ type: 'custom-title', customTitle: titulo, sessionId: 'x' })}\n`);
}
const evento = (h, ev) => lib.anexarEvento(h.env.SESSOES_WPP_DIR, ev);
// O evento que o comando recado-voz grava (aqui direto no eventos.jsonl, sem a CLI)
const recadoVoz = (h, p) => evento(h, { v: 1, tipo: 'recado-voz', at: iso(h.t), pedido: p });
const estadoArq = (h) => path.join(h.env.SESSOES_WPP_DIR, 'estado.json');
const estado = (h) => JSON.parse(fs.readFileSync(estadoArq(h), 'utf8'));
function mexer(h, fn) {
  const e = estado(h);
  fn(e);
  fs.writeFileSync(estadoArq(h), JSON.stringify(e));
}
function ligarTg(h) { mexer(h, (e) => { e.tg.offset = 0; }); }
const logs = (h) => {
  try { return fs.readFileSync(h.env.SESSOES_WPP_LOG, 'utf8').split('\n').filter(Boolean); } catch { return []; }
};
const comLog = (h, trecho) => logs(h).filter((l) => l.includes(trecho)).length;
const doRecado = (h) => logs(h).filter((l) => l.includes('recado-voz'));
const lig = (h, id) => estado(h).ligacoes?.[id];
// A Faro (S1), a Outra (S2) e a central (C1) vivas
function tresAbas(h) {
  aba(h, 'S1', 'Faro');
  aba(h, 'S2', 'Outra');
  aba(h, 'C1', NOME_CENTRAL, CENTRAL_TESTE.nome);
}
// 1 recado da ligacao pra `abaNome` dito `atrasoMs` antes de agora, tratado pelo porteiro ate a entrega -> o pedido
async function umRecado(h, { abaNome = 'Faro', atrasoMs = MIN, turno = 1 } = {}) {
  const p = pedido({ quandoMs: h.t - atrasoMs, aba: abaNome, turno });
  recadoVoz(h, p);
  await h.p.passoEventos();
  return p;
}

// ---------- T50 A: o caminho feliz ----------

test('T50 A. recado valido pra Faro: o pedido entra na fila de entrega com canal telegram, origem ligacao, providerMsgId lg-<id>, ligacao <id>, messageId null, a hora HH:MM da fala e sem nota (estado na_fila); a entrega marca entregue com entregueEm; o log diz o id e a aba, nunca o texto', async () => {
  const h = montar();
  tresAbas(h);
  const quandoMs = h.t - MIN; // 14:59:01Z = 11:59 em Brasilia
  const p = pedido({ quandoMs });
  recadoVoz(h, p);
  const at = iso(h.t);
  await h.cru.passoEventos(); // sem bombear: o pedido fica na fila
  const fila = estado(h).filaEntrega;
  assert.equal(fila.length, 1, 'o pedido na fila de entrega');
  const esperado = {
    sessionId: 'S1', nome: 'projetos-1', titulo: 'Faro', texto: TEXTO, audio: false, hora: '11:59', providerMsgId: `lg-${p.id}`,
    messageId: null, anexos: [], canal: 'telegram', origem: 'ligacao', ligacao: p.id,
  };
  assert.deepEqual(fila[0].pedido, esperado);
  assert.deepEqual(lig(h, p.id), { at, quando: p.quando, aba: 'Faro', sessionId: 'S1', titulo: 'Faro', estado: 'na_fila' });
  assert.deepEqual(h.entregas, [], 'ainda nao saiu pro mensageiro');
  await bombear(h.cru);
  assert.deepEqual(h.entregas, [esperado], '1 entrega, o pedido inteiro (sem nota)');
  const x = lig(h, p.id);
  assert.equal(x.estado, 'entregue');
  assert.equal(x.sessionId, 'S1');
  assert.equal(x.titulo, 'Faro');
  assert.equal(x.entregueEm, iso(h.t), 'entregueEm = a hora em que a entrega voltou');
  assert.equal(comLog(h, `recado-voz ${p.id} pra aba S1`), 1);
  assert.equal(logs(h).filter((l) => l.includes('TEXTO-T50')).length, 0, 'o log nunca leva o texto');
  assert.deepEqual(h.enviados, [], 'nada no grupo');
});

// ---------- T50 B: o repetido ----------

test('T50 B. o repetido nunca entrega 2 vezes: o mesmo evento 2 vezes, o mesmo id com outro texto (assinado certo) e o reenvio depois da entrega = 1 entrega, com o 1o texto, e 1 linha de log por repetido; gemeo: outro turno (outro id) entrega de novo', async () => {
  const h = montar();
  tresAbas(h);
  const quandoMs = h.t - MIN;
  const p = pedido({ quandoMs });
  const outroTexto = pedido({ quandoMs, texto: 'Outro texto com o mesmo id.' });
  assert.equal(outroTexto.id, p.id);
  recadoVoz(h, p);
  recadoVoz(h, p);
  recadoVoz(h, outroTexto);
  await h.p.passoEventos();
  recadoVoz(h, p); // o carteiro reenvia depois da entrega
  await h.p.passoEventos();
  assert.deepEqual(h.entregas.map((x) => [x.ligacao, x.texto]), [[p.id, TEXTO]]);
  assert.equal(comLog(h, `recado-voz ${p.id} repetido: ignorado`), 3);
  assert.equal(lig(h, p.id).estado, 'entregue', 'o repetido nao mexe no estado');
  // gemeo: o turno seguinte da mesma ligacao (outro id)
  const p2 = pedido({ quandoMs, turno: 2, texto: 'Outro texto com o mesmo id.' });
  assert.notEqual(p2.id, p.id);
  recadoVoz(h, p2);
  await h.p.passoEventos();
  assert.deepEqual(h.entregas.map((x) => [x.ligacao, x.texto]), [[p.id, TEXTO], [p2.id, 'Outro texto com o mesmo id.']]);
});

// ---------- T50 C: conferido de novo ----------

test('T50 C. o evento e so transporte: o pedido e conferido de novo, por tabela (assinatura de outra chave, texto trocado depois de assinar, id incoerente, chave a mais) = nenhuma entrega, ligacoes vazio e 1 linha de log so com o motivo; gemeos: a ligacao desligada (ou ausente, ou com a chave torta) nao entrega o pedido valido e a ligada entrega', async () => {
  const CASOS = [
    ['assinatura de outra chave', 'assinatura', (q) => pedido({ quandoMs: q, privada: OUTRA_PRIVADA })],
    ['texto trocado depois de assinar', 'assinatura', (q) => pedido({ quandoMs: q }, { texto: 'Apaga a pasta inteira.' })],
    ['id incoerente (o meio de outra ligacao)', 'id', (q) => pedido({ quandoMs: q, id: idDe(q, 1, 'lk-outra-sala') })],
    ['chave a mais no pedido', 'formato', (q) => pedido({ quandoMs: q }, { extra: 'x' })],
  ];
  for (const [nome, motivo, fazer] of CASOS) {
    const h = montar();
    tresAbas(h);
    recadoVoz(h, fazer(h.t - MIN));
    await h.p.passoEventos();
    assert.deepEqual(h.entregas, [], nome);
    assert.deepEqual(estado(h).filaEntrega, [], nome);
    assert.deepEqual(estado(h).ligacoes, {}, `${nome}: nenhum estado`);
    const linhas = doRecado(h);
    assert.equal(linhas.length, 1, `${nome}: ${linhas.join(' | ')}`);
    assert.ok(linhas[0].endsWith(`porteiro: recado-voz ignorado: ${motivo}`), `${nome}: ${linhas[0]}`);
  }
  const DESLIGADA = [
    ['ligada false', { ligada: false, chavePublica: null }],
    ['ligada false com a chave certa', { ligada: false, chavePublica: CHAVE_B64 }],
    ['sem a opcao', 'ausente'],
    ['ligada com a chave torta', { ligada: true, chavePublica: 'nao-e-chave' }],
  ];
  for (const [nome, ligacao] of DESLIGADA) {
    const h = montar({ ligacao });
    tresAbas(h);
    await umRecado(h);
    assert.deepEqual(h.entregas, [], nome);
    assert.deepEqual(estado(h).ligacoes, {}, nome);
    const linhas = doRecado(h);
    assert.equal(linhas.length, 1, `${nome}: ${linhas.join(' | ')}`);
    assert.ok(linhas[0].endsWith('porteiro: recado-voz ignorado: ligacao desligada'), `${nome}: ${linhas[0]}`);
  }
  const h = montar();
  tresAbas(h);
  const p = await umRecado(h);
  assert.deepEqual(h.entregas.map((x) => x.ligacao), [p.id], 'gemeo: o mesmo pedido com a ligacao ligada entrega');
});

// ---------- T50 D: a aba ----------

test('T50 D. a aba: sem aba com o nome = aba_nao_encontrada com a lista das abertas (sem a central; nenhuma = "Não há aba aberta"), nada entregue, nada no Telegram nem no grupo e 1 linha de log; 2 abas que comecam pelo nome = o motivo das duas; o nome da central nao casa (a central fica fora); gemeos: o comeco do nome casa com 1 aba, o nome exato entre as 2, e a mesma aba quando ela nao e a central', async () => {
  const naoAchou = async (h, abaNome, motivo) => {
    await h.p.esperarTelegram(15000);
    h.tg.zerar();
    const p = await umRecado(h, { abaNome });
    await h.p.esperarTelegram(15000);
    assert.deepEqual(h.entregas, [], abaNome);
    assert.deepEqual(estado(h).filaEntrega, [], abaNome);
    assert.deepEqual(h.tg.envios(), [], `${abaNome}: nada no Telegram`);
    assert.deepEqual(h.enviados, [], `${abaNome}: nada no grupo`);
    const x = lig(h, p.id);
    assert.deepEqual({ estado: x.estado, motivo: x.motivo, aba: x.aba }, { estado: 'aba_nao_encontrada', motivo, aba: abaNome });
    assert.equal(doRecado(h).length, 1, doRecado(h).join(' | '));
    return x;
  };
  let h = montar();
  tresAbas(h);
  await naoAchou(h, 'Zebra', 'Não achei a aba «Zebra» aberta no PC. Abertas: Faro, Outra.');
  h = montar();
  aba(h, 'C1', NOME_CENTRAL, CENTRAL_TESTE.nome);
  await naoAchou(h, 'Zebra', 'Não achei a aba «Zebra» aberta no PC. Não há aba aberta.');
  h = montar();
  aba(h, 'S1', 'Faro A');
  aba(h, 'S2', 'Faro B');
  aba(h, 'C1', NOME_CENTRAL, CENTRAL_TESTE.nome);
  await naoAchou(h, 'Faro', 'Tem mais de uma aba com esse nome: Faro A, Faro B.');
  h = montar();
  aba(h, 'S1', 'Faro');
  aba(h, 'C1', NOME_CENTRAL, CENTRAL_TESTE.nome);
  await naoAchou(h, NOME_CENTRAL, `Não achei a aba «${NOME_CENTRAL}» aberta no PC. Abertas: Faro.`);
  // gemeos
  h = montar();
  tresAbas(h);
  let p = await umRecado(h, { abaNome: 'Far' });
  assert.deepEqual(h.entregas.map((x) => x.sessionId), ['S1'], 'o comeco do nome casa com a Faro');
  assert.equal(lig(h, p.id).estado, 'entregue');
  h = montar();
  aba(h, 'S1', 'Faro A');
  aba(h, 'S2', 'Faro B');
  p = await umRecado(h, { abaNome: 'Faro B' });
  assert.deepEqual(h.entregas.map((x) => x.sessionId), ['S2'], 'o nome exato ganha do comeco');
  h = montar({ central: { pasta: 'C:\\projetos', nome: 'Outra central de teste' } });
  aba(h, 'S1', 'Faro');
  aba(h, 'C1', NOME_CENTRAL, CENTRAL_TESTE.nome);
  p = await umRecado(h, { abaNome: NOME_CENTRAL });
  assert.deepEqual(h.entregas.map((x) => x.sessionId), ['C1'], 'a mesma aba, quando nao e a central, recebe');
});

test('T50 D2. a aba que normaliza vazia (so pontuacao: «...», «?!») nao casa nenhuma, nem com 1 aba viva so (a Faro): aba_nao_encontrada com o motivo «Não achei a aba «...» aberta no PC. Abertas: Faro.», nada entregue, nada no Telegram nem no grupo; gemeo: na mesma cena, a aba «Faro» entrega 1 vez pra ela', async () => {
  const h = montar();
  aba(h, 'S1', 'Faro'); // a unica aba viva (e nao e a central)
  let turno = 0;
  for (const abaNome of ['...', '?!']) {
    turno += 1;
    await h.p.esperarTelegram(15000);
    h.tg.zerar();
    const p = await umRecado(h, { abaNome, turno });
    await h.p.esperarTelegram(15000);
    const x = lig(h, p.id);
    assert.deepEqual({ estado: x.estado, motivo: x.motivo, aba: x.aba }, {
      estado: 'aba_nao_encontrada', motivo: `Não achei a aba «${abaNome}» aberta no PC. Abertas: Faro.`, aba: abaNome,
    }, abaNome);
    assert.deepEqual(h.entregas, [], `${abaNome}: nada entregue`);
    assert.deepEqual(estado(h).filaEntrega, [], `${abaNome}: nada na fila`);
    assert.deepEqual(h.tg.envios(), [], `${abaNome}: nada no Telegram`);
    assert.deepEqual(h.enviados, [], `${abaNome}: nada no grupo`);
  }
  // gemeo: a mesma cena entrega quando a aba casa
  const p = await umRecado(h, { abaNome: 'Faro', turno: turno + 1 });
  assert.deepEqual(h.entregas.map((x) => [x.sessionId, x.ligacao]), [['S1', p.id]], 'a Faro recebe 1 vez');
  assert.equal(lig(h, p.id).estado, 'entregue');
});

// ---------- T50 E: o atraso ----------

test('T50 E. o atraso: dito 4 min antes = a nota «Recado dito às HH:MM e entregue com 4 min de atraso.»; 2 min e 3 min exatos = sem nota; 25 h = falhou «Recado de mais de 24 horas: não entreguei.» e nada entregue; gemeos: 23 h e 24 h exatas entregam (com a nota)', async () => {
  const entregue = async (atrasoMs) => {
    const h = montar();
    tresAbas(h);
    const p = await umRecado(h, { atrasoMs });
    assert.equal(h.entregas.length, 1, `atraso ${atrasoMs}`);
    assert.equal(lig(h, p.id).estado, 'entregue');
    return h.entregas[0];
  };
  // h.t = T0 + 1 s = 12:00:01 em Brasilia
  assert.equal((await entregue(4 * MIN)).nota, 'Recado dito às 11:56 e entregue com 4 min de atraso.');
  assert.equal((await entregue(3 * MIN + SEG)).nota, 'Recado dito às 11:57 e entregue com 3 min de atraso.');
  for (const atraso of [2 * MIN, 3 * MIN]) assert.equal('nota' in (await entregue(atraso)), false, `atraso ${atraso / MIN} min`);
  assert.equal((await entregue(23 * HORA)).nota, 'Recado dito às 13:00 e entregue com 1380 min de atraso.');
  assert.equal((await entregue(24 * HORA)).nota, 'Recado dito às 12:00 e entregue com 1440 min de atraso.');
  for (const atraso of [25 * HORA, 24 * HORA + SEG]) {
    const h = montar();
    tresAbas(h);
    const p = await umRecado(h, { atrasoMs: atraso });
    assert.deepEqual(h.entregas, [], `atraso ${atraso}`);
    assert.deepEqual(estado(h).filaEntrega, []);
    const x = lig(h, p.id);
    assert.deepEqual({ estado: x.estado, motivo: x.motivo }, { estado: 'falhou', motivo: 'Recado de mais de 24 horas: não entreguei.' });
    assert.equal(x.quando, p.quando);
  }
});

// ---------- T50 F: as travas ----------

test('T50 F. as travas: o controle travado = falhou «O controle está travado: não entreguei.» e nada na fila; o porteiro sem o Telegram = falhou «O Telegram do controle está desligado.»; os dois = travado (a trava vem antes); gemeo: tudo normal entrega', async () => {
  const falhou = async (h, motivo) => {
    tresAbas(h);
    const p = await umRecado(h);
    assert.deepEqual(h.entregas, [], motivo);
    assert.deepEqual(estado(h).filaEntrega, [], motivo);
    const x = lig(h, p.id);
    assert.deepEqual({ estado: x.estado, motivo: x.motivo, aba: x.aba, quando: x.quando }, { estado: 'falhou', motivo, aba: 'Faro', quando: p.quando });
    assert.deepEqual(h.enviados, [], 'nada no grupo');
  };
  let h = montar();
  mexer(h, (e) => { e.trava = true; });
  await falhou(h, 'O controle está travado: não entreguei.');
  h = montar({ semTg: true });
  await falhou(h, 'O Telegram do controle está desligado.');
  h = montar({ semTg: true });
  mexer(h, (e) => { e.trava = true; });
  await falhou(h, 'O controle está travado: não entreguei.');
  // gemeo
  h = montar();
  tresAbas(h);
  const p = await umRecado(h);
  assert.deepEqual(h.entregas.map((x) => x.ligacao), [p.id]);
});

// ---------- T50 G: o estado ----------

const idG = (n) => `20260929140000-abc123-t${n}`;

test('T50 G1. o estado: o porteiro novo e o estado antigo sem a chave (ou com ela torta) carregam com ligacoes {}; a faxina tira a entrada de mais de 24 h (pelo at), a chave fora do formato do id, a entrada que nao e objeto e o at ilegivel; no maximo 200, as de at mais novo; gemeos: 1 h e 23h59 ficam', async () => {
  let h = montar();
  await h.p.passoEventos();
  assert.deepEqual(estado(h).ligacoes, {}, 'o porteiro novo');
  for (const torto of [undefined, null, [], 'x']) {
    h = montar();
    mexer(h, (e) => {
      if (torto === undefined) delete e.ligacoes;
      else e.ligacoes = torto;
    });
    await h.p.passoEventos();
    assert.deepEqual(estado(h).ligacoes, {}, `estado antigo com ligacoes ${JSON.stringify(torto)}`);
  }
  h = montar();
  const agora = h.t;
  const entrada = (msAtras) => ({ at: iso(agora - msAtras), quando: iso(agora - msAtras - MIN), aba: 'Faro', estado: 'entregue' });
  mexer(h, (e) => {
    e.ligacoes = {
      [idG(1)]: entrada(25 * HORA),
      [idG(2)]: entrada(HORA),
      [idG(3)]: entrada(24 * HORA - SEG),
      [idG(4)]: entrada(24 * HORA + SEG),
      'nao-e-id': entrada(HORA),
      [idG(5)]: 'nao e objeto',
      [idG(6)]: { ...entrada(HORA), at: 'ontem' },
    };
  });
  await h.p.passoEventos();
  assert.deepEqual(Object.keys(estado(h).ligacoes).sort(), [idG(2), idG(3)]);
  assert.deepEqual(estado(h).ligacoes[idG(2)], entrada(HORA), 'a entrada que fica nao muda');
  // o teto: 205 entradas, ficam as 200 de at mais novo
  h = montar();
  mexer(h, (e) => {
    e.ligacoes = {};
    for (let i = 1; i <= 205; i += 1) e.ligacoes[idG(i)] = entrada(i * MIN);
  });
  await h.p.passoEventos();
  const ficaram = Object.keys(estado(h).ligacoes);
  assert.equal(ficaram.length, 200);
  assert.deepEqual(ficaram.sort(), Array.from({ length: 200 }, (_, i) => idG(i + 1)).sort());
});

test('T50 G2. o estado antigo sem ligacoes no disco: o porteiro religado sobe e trata o recado normalmente (entregue)', async () => {
  const h = montar();
  tresAbas(h);
  mexer(h, (e) => { delete e.ligacoes; });
  h.cru = criarPorteiro(h.opcoes);
  h.p = comBomba(h.cru);
  const p = await umRecado(h);
  assert.deepEqual(h.entregas.map((x) => x.ligacao), [p.id]);
  assert.equal(lig(h, p.id).estado, 'entregue');
});

// ---------- T50 H: o rodar ----------

test('T50 H. pelo fonte: o rodar passa o bloco ligacao do config.json (ligacaoDoConfig) ao criarPorteiro, que aceita a opcao ligacao (padrao null)', () => {
  const src = fs.readFileSync(PORTEIRO, 'utf8');
  assert.match(src, /\n\s+ligacao: ligacaoDoConfig\(cfg\),/);
  assert.match(src, /\n\s+ligacao = null,\r?\n\} = \{\}\) \{/);
});
