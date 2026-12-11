// Testes da T51 (PLANO-TELEGRAM.md, "T51 — no painel, a conversa mais recente em cima dentro de cada grupo"; pedido do
// dono pelo áudio, na rua: «dentro de cada menu, a conversa mais recente em cima, e a mais antiga embaixo [...]
// Esperando por você, mesma coisa»). Os dados do painel padrão (dadosPainelCru):
// - E1 a E3: Esperando você = a pergunta mais recente primeiro (o pedido de OK pela hora em que foi criado); empate pelo
//   título; sem hora legível no fim. Gêmeo: o "pendencias" do grupo segue da mais antiga pra mais nova.
// - A1: Aguardando = a pergunta mais recente primeiro (a hora da pergunta, não a do mover). Gêmeo: a linha "Aguardando
//   (N)" do "pendencias" segue na ordem de antes.
// - T1: Trabalhando = a que começou a trabalhar por último primeiro (mexeuDe), não a ordem do nome do arquivo do
//   registro; sem hora nenhuma = em cima (conta como agora); empate pelo título. P1: as Paradas como estavam.
// - F1: a foto da central (painelLista.dentro) na ordem nova dentro de cada lugar.
// Isolamento: pastas temporarias via SESSOES_WPP_DIR, CLAUDE_SESSIONS_DIR, CLAUDE_PROJECTS_DIR e SESSOES_WPP_LOG (nunca o
// ~/.claude real). Nenhuma rede: `tg` e `wpp` sao dubles; o pedido de OK e um arquivo na pasta temporaria. Harness
// copiado (enxuto) do tests/porteiro-t24.test.mjs. Nomes de aba sinteticos.
// Rodar: node --test --test-reporter=tap "tests/porteiro-t51.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pastaTemp } from './lib/pasta-temp.cjs';
import { criarPorteiro } from '../porteiro.mjs';
import { NUMERO_DONO } from './lib/dados-whatsapp.mjs';
import { CENTRAL_TESTE, RAIZES_TESTE } from './lib/dados-central.mjs';
// As horas esperadas aqui sao as de Brasilia: sem TZ = Brasilia, pra este processo e pros filhos.
process.env.TZ ??= 'America/Sao_Paulo';

const require = createRequire(import.meta.url);
const lib = require('../hooks/lib/sessoes-wpp.js');

const MIN = 60 * 1000;
const T0 = Date.parse('2026-10-14T15:00:00Z'); // 12:00 em Brasilia
const iso = (ms) => new Date(ms).toISOString();
const DONO = 700100200;
const BOT = 700900800;
const BOT_NOME = 'Teste_ControleBot';
const S = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SC = S(99); // a central
const CENTRAL = 'Central de sessões de teste';
const CAB = '🎛️ *Controle de sessões*'; // cabecalho das frases do WhatsApp

// ---------- harness (copia enxuta do tests/porteiro-t24.test.mjs) ----------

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
  tg.enviar = async (pedido) => {
    gravar('enviar', [pedido]);
    tg.enviadas += 1;
    return { ok: true, messageId: 900 + tg.enviadas, formato: 'rich' };
  };
  tg.editar = async (messageId, pedido) => { gravar('editar', [messageId, pedido]); return { ok: true }; };
  tg.editarBotoes = async (messageId, botoes) => { gravar('editarBotoes', [messageId, botoes]); return { ok: true }; };
  tg.apagar = async (messageId) => { gravar('apagar', [messageId]); return { ok: true }; };
  tg.responderToque = async (id, texto) => { gravar('responderToque', [id, texto]); return { ok: true }; };
  tg.baixar = async () => ({ ok: false, erro: 'sem rede no teste' });
  tg.quemSou = async () => { gravar('quemSou', []); return { ok: true, id: BOT, username: BOT_NOME }; };
  tg.definirComandos = async () => ({ ok: true });
  tg.de = (metodo) => tg.chamadas.filter((c) => c.metodo === metodo);
  tg.zerar = () => { tg.chamadas.length = 0; };
  return tg;
}

function montar() {
  const raiz = pastaTemp('porteiro-t51-');
  const env = {
    SESSOES_WPP_DIR: path.join(raiz, 'estado'),
    CLAUDE_SESSIONS_DIR: path.join(raiz, 'sessions'),
    CLAUDE_PROJECTS_DIR: path.join(raiz, 'projects'),
    SESSOES_WPP_LOG: path.join(raiz, 'porteiro.log'),
  };
  for (const d of [env.SESSOES_WPP_DIR, env.CLAUDE_SESSIONS_DIR, env.CLAUDE_PROJECTS_DIR]) fs.mkdirSync(d, { recursive: true });
  const h = { raiz, env, t: T0, idle: 0, grupo: [], enviados: [], entregas: [], nReg: 0, nMsg: 0, nUpd: 100, nMid: 7000 };
  let seq = 0;
  const wpp = {
    async lerGrupo(limit) { return h.grupo.slice(-limit); },
    async enviarGrupo(texto, opts) {
      h.enviados.push({ texto, opts });
      seq += 1;
      return { ok: true, providerMsgId: `P${seq}`, messageId: `U${seq}` };
    },
    async reagir() { return { ok: true }; },
    async editarGrupo() { return { ok: true }; },
  };
  const mensageiro = { async entregar(p) { h.entregas.push(p); return { status: 'enviado', detalhe: '' }; } };
  h.tg = dubleTg(h);
  h.cru = criarPorteiro({
    wpp, numeroDono: NUMERO_DONO, mensageiro, ocioso: async () => h.idle, agora: () => h.t, env, abrirCentral: () => {},
    rand: randFixo(), dormir: async (ms) => { h.t += ms; }, central: CENTRAL_TESTE, raizesSessao: RAIZES_TESTE,
    tg: h.tg, identTg: { chatId: DONO, botId: BOT },
  });
  h.p = comBomba(h.cru);
  h.t += 1000; // mensagens dos testes nascem depois do cursor inicial
  mexer(h, (e) => { e.tg.offset = 0; });
  h.tg.usuarioBot = BOT_NOME;
  return h;
}

function transcript(h, sessionId, entradas) {
  const dir = path.join(h.env.CLAUDE_PROJECTS_DIR, 'c--projetos');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${sessionId}.jsonl`), entradas.map((x) => `${JSON.stringify(x)}\n`).join(''));
}
const custom = (t) => ({ type: 'custom-title', customTitle: t, sessionId: 'x' });
// a aba viva parada (o registro com a hora da criacao), como no tests/porteiro-t24.test.mjs
function aba(h, sessionId, titulo, name = 'projetos-42') {
  h.nReg += 1;
  const reg = { pid: process.pid, sessionId, cwd: 'c:\\projetos', entrypoint: 'claude-vscode', name, nameSource: 'derived', status: 'idle', updatedAt: h.t };
  fs.writeFileSync(path.join(h.env.CLAUDE_SESSIONS_DIR, `${100000 + h.nReg}.json`), JSON.stringify(reg));
  transcript(h, sessionId, [custom(titulo)]);
}
// T51: o registro com o nome de arquivo escolhido (`<arquivo>.json`), o status e a hora do status (statusUpdatedAt,
// updatedAt e startedAt iguais; `hora` null = o registro sem hora nenhuma)
function registro(h, arquivo, { sid, titulo, status, hora }) {
  const reg = { pid: process.pid, sessionId: sid, cwd: 'c:\\projetos', entrypoint: 'claude-vscode', name: 'projetos-42', nameSource: 'derived', status };
  if (hora !== null) Object.assign(reg, { statusUpdatedAt: hora, updatedAt: hora, startedAt: hora });
  fs.writeFileSync(path.join(h.env.CLAUDE_SESSIONS_DIR, `${arquivo}.json`), JSON.stringify(reg));
  transcript(h, sid, [custom(titulo)]);
}
const evento = (h, ev) => lib.anexarEvento(h.env.SESSOES_WPP_DIR, ev);
function msg(h, o = {}) {
  h.nMsg += 1;
  const m = {
    id: `uuid-${h.nMsg}`, provider_msg_id: `PROV${h.nMsg}`, quoted_msg_id: null, sent_by_agent: false, message_type: 'text',
    content: null, transcription: null, direction: 'received', from_me: false, sender_phone: NUMERO_DONO, message_ts: iso(h.t), ...o,
  };
  h.grupo.push(m);
  return m;
}
const estado = (h) => JSON.parse(fs.readFileSync(path.join(h.env.SESSOES_WPP_DIR, 'estado.json'), 'utf8'));
function mexer(h, fn) {
  const arq = path.join(h.env.SESSOES_WPP_DIR, 'estado.json');
  const e = JSON.parse(fs.readFileSync(arq, 'utf8'));
  fn(e);
  fs.writeFileSync(arq, JSON.stringify(e));
}
const painel = (h) => estado(h).tg.painel?.dados ?? null;
function msgTg(h, texto) {
  h.nUpd += 1;
  h.nMid += 1;
  return {
    update_id: h.nUpd,
    message: {
      message_id: h.nMid, date: Math.floor(h.t / 1000), text: texto,
      chat: { id: DONO, type: 'private', first_name: 'Davi' }, from: { id: DONO, is_bot: false, first_name: 'Davi' },
    },
  };
}
async function lerTg(h, updates) {
  h.tg.lotes.push(updates);
  await h.p.esperarTelegram(15000);
}
async function abrirPainel(h) {
  await lerTg(h, [msgTg(h, '/painel')]);
  return painel(h);
}
// "HH:MM" de Brasilia no dia do T0 (T0 = 12:00)
const aos = (hhmm) => { const [hh, mm] = hhmm.split(':').map(Number); return T0 + ((hh - 12) * 60 + mm) * MIN; };
// a pergunta da aba no e.ultimosParou (o parou que precisa dele); `finalTs` texto = a hora torta, como veio
function perguntas(h, lista) {
  mexer(h, (e) => {
    for (const [sid, titulo, quando] of lista) {
      const finalTs = /^\d\d:\d\d$/.test(quando) ? iso(aos(quando)) : quando;
      const at = /^\d\d:\d\d$/.test(quando) ? finalTs : iso(h.t);
      e.ultimosParou[sid] = { finalTs, precisa: true, at, titulo, nome: null, pergunta: `Pergunta do ${titulo}?` };
    }
  });
}
function pedidoOk(h, { codigo, sessionId, criado, expira }) {
  const dir = path.join(h.env.SESSOES_WPP_DIR, 'oks');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${codigo}.json`), JSON.stringify({
    v: 1, codigo, sessionId, tipo: 'crm', acao: 'x', hashAcao: 'h', destinatarios: null,
    criadoEm: iso(criado), expiraEm: iso(expira), providerMsgId: 'P1', messageId: 'uuid-a', status: 'pendente',
  }));
}
const aguardarEv = (h, sessoes) => evento(h, {
  v: 1, tipo: 'aguardar', at: iso(h.t), sessoes, voltar: false, providerMsgId: 'PROV-X', por: SC,
});
async function pendencias(h) {
  h.enviados.length = 0;
  msg(h, { content: 'pendencias' });
  await h.p.passoGrupo();
  assert.equal(h.enviados.length, 1, JSON.stringify(h.enviados));
  return h.enviados[0].texto;
}
const titulos = (lista) => (lista ?? []).map((x) => x.titulo);

// A cena do Esperando: Alfa (pergunta das 11:00), Bravo (10:00) e Charlie (12:00), vivas e paradas; as perguntas gravadas
// fora de ordem (11:00, 12:00, 10:00); o painel as 12:30.
function tresPerguntas(h) {
  aba(h, S(1), 'Alfa');
  aba(h, S(2), 'Bravo');
  aba(h, S(3), 'Charlie');
  perguntas(h, [[S(1), 'Alfa', '11:00'], [S(3), 'Charlie', '12:00'], [S(2), 'Bravo', '10:00']]);
  h.t = aos('12:30');
}

// ---------- E. Esperando você ----------

test('T51 E1. Esperando: a pergunta mais recente primeiro (12:00, 11:00, 10:00), gravadas fora de ordem; gemeo: o "pendencias" do grupo, na mesma cena, segue 10:00, 11:00, 12:00', async () => {
  const h = montar();
  tresPerguntas(h);
  const d = await abrirPainel(h);
  assert.deepEqual(d.esperando.map((x) => [x.titulo, x.hora, x.sid]), [
    ['Charlie', iso(aos('12:00')), S(3)], ['Alfa', iso(aos('11:00')), S(1)], ['Bravo', iso(aos('10:00')), S(2)],
  ]);
  const html = h.tg.de('enviar').at(-1).args[0].html;
  const pos = ['Charlie', 'Alfa', 'Bravo'].map((t) => html.indexOf(`>${t}</a>`));
  assert.ok(pos.every((p) => p > 0) && pos[0] < pos[1] && pos[1] < pos[2], `a tela na mesma ordem: ${html}`);
  // gemeo: o texto do grupo (itensPendencias) nao muda de ordem
  assert.equal(await pendencias(h), [
    CAB, '- Bravo (10:00): Pergunta do Bravo?', '- Alfa (11:00): Pergunta do Alfa?', '- Charlie (12:00): Pergunta do Charlie?',
  ].join('\n'));
});

test('T51 E2. Esperando: empate na hora = pelo titulo (Alfa antes de Bravo); a hora ilegivel (finalTs torto) vai pro fim, depois da mais antiga, e as tortas entre si pelo titulo', async () => {
  const h = montar();
  aba(h, S(1), 'Bravo');
  aba(h, S(2), 'Eco');
  aba(h, S(3), 'Charlie');
  aba(h, S(4), 'Alfa');
  aba(h, S(5), 'Delta');
  perguntas(h, [
    [S(2), 'Eco', 'hora torta'], [S(1), 'Bravo', '11:00'], [S(3), 'Charlie', '10:00'], [S(4), 'Alfa', '11:00'], [S(5), 'Delta', 'ontem'],
  ]);
  h.t = aos('12:30');
  const d = await abrirPainel(h);
  assert.deepEqual(d.esperando.map((x) => [x.titulo, x.sid]), [
    ['Alfa', S(4)], ['Bravo', S(1)], ['Charlie', S(3)], ['Delta', S(5)], ['Eco', S(2)],
  ]);
  // gemeo: no "pendencias" a ordem crescente de antes (a torta tambem no fim)
  const nomes = (await pendencias(h)).split('\n').map((l) => /^- (\S+) \(/.exec(l)?.[1]).filter(Boolean);
  assert.deepEqual(nomes, ['Charlie', 'Alfa', 'Bravo', 'Delta', 'Eco']);
});

test('T51 E3. Esperando com pedido de OK aberto: o pedido (criado as 11:30) entra entre a pergunta das 12:00 e a das 11:00; gemeo: no "pendencias" ele entra entre a das 11:00 e a das 12:00', async () => {
  const h = montar();
  aba(h, S(4), 'Delta'); // viva, parada, sem pergunta: so o pedido de OK
  tresPerguntas(h);
  pedidoOk(h, { codigo: 'ABC234', sessionId: S(4), criado: aos('11:30'), expira: aos('13:30') });
  const d = await abrirPainel(h);
  assert.deepEqual(d.esperando.map((x) => [x.titulo, x.hora]), [
    ['Charlie', iso(aos('12:00'))], ['Delta', iso(aos('11:30'))], ['Alfa', iso(aos('11:00'))], ['Bravo', iso(aos('10:00'))],
  ]);
  const nomes = (await pendencias(h)).split('\n').map((l) => /^- (\S+) \(/.exec(l)?.[1]).filter(Boolean);
  assert.deepEqual(nomes, ['Bravo', 'Alfa', 'Delta', 'Charlie']);
});

// ---------- A. Aguardando ----------

test('T51 A1. Aguardando: as 3 perguntas movidas fora da ordem delas (a das 12:00 primeiro) saem 12:00, 11:00, 10:00 (a hora da pergunta manda, nao a do mover); gemeo: a linha "Aguardando (3)" do "pendencias" segue 10:00, 11:00, 12:00', async () => {
  const h = montar();
  aba(h, SC, CENTRAL, 'repos-99');
  tresPerguntas(h);
  const movida = {};
  for (const [hhmm, sid] of [['12:20', S(3)], ['12:21', S(2)], ['12:22', S(1)]]) { // Charlie (12:00), Bravo (10:00), Alfa (11:00)
    h.t = aos(hhmm);
    movida[sid] = iso(h.t);
    aguardarEv(h, [sid]);
    await h.p.passoEventos();
  }
  assert.deepEqual(Object.keys(estado(h).aguardando).sort(), [S(1), S(2), S(3)].sort(), 'as 3 no Aguardando');
  h.t = aos('12:30');
  const d = await abrirPainel(h);
  assert.deepEqual(d.esperando, [], 'nada no Esperando');
  assert.deepEqual(d.aguardando.map((x) => [x.titulo, x.hora, x.em]), [
    ['Charlie', iso(aos('12:00')), movida[S(3)]], ['Alfa', iso(aos('11:00')), movida[S(1)]], ['Bravo', iso(aos('10:00')), movida[S(2)]],
  ]);
  // gemeo: o texto do grupo (itensPendencias) nao muda de ordem
  assert.equal(await pendencias(h), [CAB, 'Nada esperando resposta sua.', 'Aguardando (3): Bravo, Alfa, Charlie.'].join('\n'));
});

// ---------- T. Trabalhando (e P. Paradas) ----------

test('T51 T1. Trabalhando: a que comecou a trabalhar por ultimo primeiro (12:00, 11:00, 10:00), nao a ordem do nome do arquivo do registro (10:00, 12:00, 11:00); P1: as Paradas seguem a que mexeu por ultimo primeiro', async () => {
  const h = montar();
  // gravados fora de ordem; pelo nome do arquivo: Bravo (10:00), Charlie (12:00), Alfa (11:00), Delta e Eco
  registro(h, 200003, { sid: S(1), titulo: 'Alfa', status: 'busy', hora: aos('11:00') });
  registro(h, 200005, { sid: S(5), titulo: 'Eco', status: 'idle', hora: aos('11:30') });
  registro(h, 200001, { sid: S(2), titulo: 'Bravo', status: 'busy', hora: aos('10:00') });
  registro(h, 200004, { sid: S(4), titulo: 'Delta', status: 'idle', hora: aos('10:30') });
  registro(h, 200002, { sid: S(3), titulo: 'Charlie', status: 'busy', hora: aos('12:00') });
  h.t = aos('12:30');
  const d = await abrirPainel(h);
  assert.deepEqual(d.trabalhando, [{ titulo: 'Charlie', sid: S(3) }, { titulo: 'Alfa', sid: S(1) }, { titulo: 'Bravo', sid: S(2) }]);
  assert.deepEqual(titulos(d.paradas), ['Eco', 'Delta'], 'P1: as Paradas como estavam');
  const html = h.tg.de('enviar').at(-1).args[0].html;
  const pos = ['Charlie', 'Alfa', 'Bravo'].map((t) => html.indexOf(`>${t}</a>`));
  assert.ok(pos.every((p) => p > 0) && pos[0] < pos[1] && pos[1] < pos[2], `a tela na mesma ordem: ${html}`);
});

test('T51 T1b. Trabalhando: empate na hora = pelo titulo (Alfa antes de Bravo); o registro sem hora nenhuma conta como agora (em cima)', async () => {
  const h = montar();
  // pelo nome do arquivo: Bravo (11:00), Delta (12:00), Charlie (sem hora), Alfa (11:00)
  registro(h, 200004, { sid: S(1), titulo: 'Alfa', status: 'busy', hora: aos('11:00') });
  registro(h, 200003, { sid: S(3), titulo: 'Charlie', status: 'busy', hora: null });
  registro(h, 200001, { sid: S(2), titulo: 'Bravo', status: 'busy', hora: aos('11:00') });
  registro(h, 200002, { sid: S(4), titulo: 'Delta', status: 'busy', hora: aos('12:00') });
  h.t = aos('12:30');
  const d = await abrirPainel(h);
  assert.deepEqual(titulos(d.trabalhando), ['Charlie', 'Delta', 'Alfa', 'Bravo']);
});

// ---------- F. a foto da central ----------

test('T51 F1. a foto da central (painelLista.dentro): cada lugar na ordem nova (Esperando, Aguardando e Trabalhando a mais recente primeiro; Paradas como estavam)', async () => {
  const h = montar();
  aba(h, S(1), 'Alfa'); // Esperando, 10:00
  aba(h, S(2), 'Bravo'); // Esperando, 12:00
  aba(h, S(3), 'Charlie'); // Aguardando, pergunta das 10:30
  aba(h, S(4), 'Delta'); // Aguardando, pergunta das 11:30
  perguntas(h, [[S(1), 'Alfa', '10:00'], [S(4), 'Delta', '11:30'], [S(2), 'Bravo', '12:00'], [S(3), 'Charlie', '10:30']]);
  mexer(h, (e) => {
    e.aguardando = {
      [S(3)]: { em: iso(aos('12:05')), finalTs: iso(aos('10:30')) },
      [S(4)]: { em: iso(aos('12:02')), finalTs: iso(aos('11:30')) },
    };
  });
  registro(h, 200001, { sid: S(5), titulo: 'Eco', status: 'busy', hora: aos('10:00') });
  registro(h, 200002, { sid: S(6), titulo: 'Foxtrot', status: 'busy', hora: aos('11:00') });
  registro(h, 200003, { sid: S(7), titulo: 'Golf', status: 'idle', hora: aos('10:15') });
  registro(h, 200004, { sid: S(8), titulo: 'Hotel', status: 'idle', hora: aos('11:15') });
  h.t = aos('12:30');
  await abrirPainel(h);
  assert.deepEqual(estado(h).painelLista.dentro.map((x) => [x.titulo, x.lugar]), [
    ['Bravo', 'Esperando você'], ['Alfa', 'Esperando você'],
    ['Delta', 'Aguardando'], ['Charlie', 'Aguardando'],
    ['Foxtrot', 'Trabalhando'], ['Eco', 'Trabalhando'],
    ['Hotel', 'Paradas'], ['Golf', 'Paradas'],
  ]);
});
