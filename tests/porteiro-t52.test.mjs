// Testes da T52 (PLANO-TELEGRAM.md, "T52 — o pedido de permissão do app sem o comando na mensagem"), parte do porteiro.
// Por que existe: o pedido de permissão do app mostrava o comando inteiro do terminal na mensagem com os botões (caso
// real 11/12/2026: «eu só não quero que apareça esse monte de código feio que eu mandei no print»). Agora a mensagem
// com os botões e a mensagem fechada levam só a frase; o comando (o `detalhe` do pedido) só aparece no bloco aberto pelo
// «Mais informações», na linha `Detalhe técnico: ...`, e o Sim nessa mensagem aberta confere como sempre.
// Isolamento e harness: copiados do tests/porteiro-permissao.test.mjs (pastas temporárias, Telegram e relógio dublados).
// Rodar: node --test "tests/porteiro-t52.test.mjs"
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pastaTemp } from './lib/pasta-temp.cjs';
import { criarPorteiro } from '../porteiro.mjs';
import { montarBlocoOk } from '../lib/ok-tg.mjs';
import { montarOkTg } from '../lib/ok-tg.mjs'; // C3: a mensagem própria do pedido
import { horaBRT } from '../lib/formato.mjs';
import { NUMERO_DONO } from './lib/dados-whatsapp.mjs';
import { CENTRAL_TESTE, RAIZES_TESTE } from './lib/dados-central.mjs';


const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-11T15:00:00Z'); // 12:00 em Brasilia
const iso = (ms) => new Date(ms).toISOString();
const DONO = 700100200;
const BOT = 700900800;
const ACAO = 'A aba quer rodar um comando no terminal: Limpa a pasta temporária';
const DET = 'rm -rf "C:/tmp/x"; ls -d C:/tmp | head -1; git -C C:/tmp/x branch -D t52 | tail -1';
const MARCA_DET = 'branch -D t52'; // pedaço do comando que só o detalhe tem
const ANOTEI_SIM = 'Anotei: Sim. Passando pra aba.';

// ---------- harness (copiado do tests/porteiro-permissao.test.mjs) ----------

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
  const tg = { chamadas: [], lotes: [] };
  const gravar = (metodo, args, id) => { tg.chamadas.push({ metodo, args, id }); };
  const novoId = () => { h.nMid += 1; return h.nMid; };
  tg.lerAtualizacoes = async (args) => {
    gravar('lerAtualizacoes', [{ ...args }]);
    if (tg.chamadas.length > 20000) throw new Error('duble: leitura demais (laco sem fim?)');
    const lote = tg.lotes.shift();
    if (lote === undefined) {
      h.t += (Number(args?.esperaS) || 0) * 1000;
      return [];
    }
    return lote;
  };
  const criar = (metodo, extra = () => ({})) => async (pedido) => {
    const id = novoId();
    gravar(metodo, [pedido], id);
    return { ok: true, messageId: id, ...extra(pedido) };
  };
  tg.enviar = criar('enviar', (pedido) => ({ formato: typeof pedido?.html === 'string' && pedido.html !== '' ? 'rich' : 'classico' }));
  tg.enviarVoz = criar('enviarVoz');
  tg.enviarTexto = criar('enviarTexto');
  tg.editar = async (messageId, pedido) => { gravar('editar', [messageId, pedido]); return { ok: true }; };
  tg.editarTexto = async (messageId, pedido) => { gravar('editarTexto', [messageId, pedido]); return { ok: true }; };
  tg.editarBotoes = async (messageId, botoes) => { gravar('editarBotoes', [messageId, botoes]); return { ok: true }; };
  tg.apagar = async (messageId) => { gravar('apagar', [messageId]); return { ok: true }; };
  tg.responderToque = async (id, texto) => { gravar('responderToque', [id, texto]); return { ok: true }; };
  tg.baixar = async () => ({ ok: false, erro: 'duble sem download' });
  tg.quemSou = async () => { gravar('quemSou', []); return { ok: true, id: BOT, username: 'Teste_ControleBot' }; };
  tg.definirComandos = async (c) => { gravar('definirComandos', [c]); return { ok: true }; };
  tg.de = (metodo) => tg.chamadas.filter((c) => c.metodo === metodo);
  return tg;
}

function montar({ prefixo = 't52-p-' } = {}) {
  const raiz = pastaTemp(prefixo);
  const env = {
    SESSOES_WPP_DIR: path.join(raiz, 'estado'),
    CLAUDE_SESSIONS_DIR: path.join(raiz, 'sessions'),
    CLAUDE_PROJECTS_DIR: path.join(raiz, 'projects'),
    SESSOES_WPP_LOG: path.join(raiz, 'porteiro.log'),
  };
  for (const d of [env.SESSOES_WPP_DIR, env.CLAUDE_SESSIONS_DIR, env.CLAUDE_PROJECTS_DIR]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(env.SESSOES_WPP_DIR, 'config.json'), JSON.stringify({ telegram: { ligado: true, ok: { ligado: true } } }));
  const h = { raiz, env, t: T0, idle: 0, grupo: [], enviados: [], reacoes: [], edicoesGrupo: [], entregas: [], nReg: 0, nUpd: 100, nMid: 7000 };
  let seq = 0;
  h.wpp = {
    async lerGrupo(limit) { return h.grupo.slice(-limit); },
    async enviarGrupo(texto, opts) {
      h.enviados.push({ texto, opts });
      seq += 1;
      return { ok: true, providerMsgId: `P${seq}`, messageId: `U${seq}` };
    },
    async reagir(messageId, emoji) { h.reacoes.push({ messageId, emoji }); return { ok: true }; },
    async editarGrupo(messageId, texto) { h.edicoesGrupo.push({ messageId, texto }); return { ok: true }; },
  };
  h.mensageiro = {
    async entregar(p) {
      h.entregas.push(p);
      return { status: 'enviado', detalhe: '' };
    },
  };
  h.tg = dubleTg(h);
  h.opcoes = {
    wpp: h.wpp, numeroDono: NUMERO_DONO, mensageiro: h.mensageiro, ocioso: async () => h.idle, agora: () => h.t, env, ensaio: false,
    abrirCentral: () => {}, rand: randFixo(), dormir: async (ms) => { h.t += ms; },
    tg: h.tg, identTg: { chatId: DONO, botId: BOT }, central: CENTRAL_TESTE, raizesSessao: RAIZES_TESTE,
    canalPrincipal: 'telegram',
  };
  h.cru = criarPorteiro(h.opcoes);
  h.p = comBomba(h.cru);
  h.t += 1000; // o que o teste cria nasce depois do estado novo (e do iniciadoEm)
  return h;
}

function sessao(h, { sessionId, name = 'projetos-42', status = 'idle', pid = process.pid, entrypoint = 'claude-vscode' }) {
  h.nReg += 1;
  const reg = { pid, sessionId, cwd: 'c:\\projetos', entrypoint, name, nameSource: 'derived', status, updatedAt: h.t };
  fs.writeFileSync(path.join(h.env.CLAUDE_SESSIONS_DIR, `${100000 + h.nReg}.json`), JSON.stringify(reg));
}
function transcript(h, sessionId, entradas, pasta = 'c--projetos') {
  const dir = path.join(h.env.CLAUDE_PROJECTS_DIR, pasta);
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${sessionId}.jsonl`), entradas.map((x) => `${JSON.stringify(x)}\n`).join(''));
}
const custom = (t) => ({ type: 'custom-title', customTitle: t, sessionId: 'x' });
function aba(h, sessionId, titulo, name = 'projetos-42') {
  sessao(h, { sessionId, name });
  transcript(h, sessionId, [custom(titulo)]);
}
const estado = (h) => JSON.parse(fs.readFileSync(path.join(h.env.SESSOES_WPP_DIR, 'estado.json'), 'utf8'));
function mexer(h, fn) {
  const arq = path.join(h.env.SESSOES_WPP_DIR, 'estado.json');
  const e = JSON.parse(fs.readFileSync(arq, 'utf8'));
  fn(e);
  fs.writeFileSync(arq, JSON.stringify(e));
}
const ligarTg = (h) => mexer(h, (e) => { e.tg.offset = 0; }); // historico ja pulado
async function ligarRua(h) {
  h.idle = 30 * MIN;
  await h.p.passoMinuto();
  assert.equal(estado(h).modoRua.ligado, true);
}
const chamado = (h, sid) => estado(h).tg.chamados[sid];
const okDe = (h, cod) => estado(h).okTg?.mensagens?.[cod];
const desde = (h, marca) => h.tg.chamadas.slice(marca);
const respostas = (chs) => chs.filter((c) => c.metodo === 'responderToque').map((c) => (c.args[1] === undefined ? null : c.args[1]));
const recadosOk = (h) => h.entregas.filter((x) => typeof x.providerMsgId === 'string' && x.providerMsgId.startsWith('tgok-u'));
const comBotaoDoOk = (pedido, cod) => Array.isArray(pedido?.botoes) && pedido.botoes.flat().some((b) => b?.dados === `k:${cod}:s`);
const rotulos = (botoes) => botoes.map((l) => l.map((b) => b.texto));

function semTags(html) {
  return String(html ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}
function ultimaVersao(h, id) {
  let v = null;
  for (const c of h.tg.chamadas) {
    if (c.metodo === 'enviar' && c.id === id) v = c.args[0];
    if (c.metodo === 'editar' && c.args[0] === id) v = c.args[1];
  }
  return v;
}
const apiTeclado = (botoes) => ({
  inline_keyboard: botoes.map((l) => l.map((b) => ({ text: b.texto, callback_data: b.dados, ...(b.estilo ? { style: b.estilo } : {}) }))),
});
function toqueNaTela(h, p, acao, { messageId, texto, botoes }) {
  h.nUpd += 1;
  return {
    update_id: h.nUpd,
    callback_query: {
      id: `q${h.nUpd}`, from: { id: DONO, is_bot: false, first_name: 'Davi' }, chat_instance: '-1',
      data: `k:${p.codigo}:${{ sim: 's', nao: 'n', info: 'i' }[acao]}`,
      message: {
        message_id: messageId, from: { id: BOT, is_bot: true, first_name: 'Bot de Teste' }, chat: { id: DONO, type: 'private', first_name: 'Davi' },
        date: Math.floor(h.t / 1000), text: texto, reply_markup: apiTeclado(botoes),
      },
    },
  };
}
function toqueNaTelaDeAgora(h, p, acao, tela) {
  const v = ultimaVersao(h, tela);
  return toqueNaTela(h, p, acao, { messageId: tela, texto: semTags(v.classico), botoes: v.botoes });
}

// Pedido de permissão como o ok-wpp grava (oks/<COD>.json), COM o detalhe logo depois da ação (T52).
const arqOk = (h, cod) => path.join(h.env.SESSOES_WPP_DIR, 'oks', `${cod}.json`);
function pedidoOk(h, { codigo = 'ABC234', sessionId = 'S1', criado = h.t, validadeMin = 10 } = {}) {
  fs.mkdirSync(path.dirname(arqOk(h, codigo)), { recursive: true });
  const p = {
    v: 1, codigo, sessionId, titulo: 'Faro', tipo: 'permissao', acao: ACAO, detalhe: DET, hashAcao: 'h', destinatarios: null,
    libera: 'esta ação, 1 vez', criadoEm: iso(criado), expiraEm: iso(criado + validadeMin * MIN), providerMsgId: null, messageId: null,
    status: 'pendente',
  };
  fs.writeFileSync(arqOk(h, codigo), JSON.stringify(p, null, 2));
  return p;
}
async function preparar(h) {
  aba(h, 'S1', 'Faro');
  ligarTg(h);
  await ligarRua(h);
  await h.p.esperarTelegram(2000);
}
async function comOkNaAba(h, o = {}) {
  await preparar(h);
  const p = pedidoOk(h, o);
  await h.p.esperarTelegram(2000);
  const c = chamado(h, 'S1');
  assert.ok(c && c.mensagem && Number.isSafeInteger(c.mensagem.messageId), 'a mensagem da aba saiu');
  return { p, tela: c.mensagem.messageId };
}
function mudarPedido(h, cod, campos) {
  const p = JSON.parse(fs.readFileSync(arqOk(h, cod), 'utf8'));
  fs.writeFileSync(arqOk(h, cod), JSON.stringify({ ...p, ...campos }, null, 2));
}
const temR = (chs) => chs.some((c) => JSON.stringify(c.args).includes('"r:'));
const ultimaEdicao = (h, tela, marca) => desde(h, marca).filter((c) => c.metodo === 'editar' && c.args[0] === tela).at(-1);
async function tocarNaAba(h, p, acao, tela) {
  const u = toqueNaTelaDeAgora(h, p, acao, tela);
  h.tg.lotes.push([u]);
  await h.p.esperarTelegram(5000);
  await bombear(h.cru);
  return u;
}
async function abrirInfo(h, p, tela) {
  const marca = h.tg.chamadas.length;
  h.tg.lotes.push([toqueNaTelaDeAgora(h, p, 'info', tela)]);
  await h.p.esperarTelegram(5000);
  return desde(h, marca).filter((c) => c.metodo === 'editar' && c.args[0] === tela);
}

// C3: o pedido na mensagem PRÓPRIA (o enviarTexto do porteiro, fora da tela da aba). A chave telegram.ok.naAba: false do
// config volta a esse caminho; o porteiro lê o config 1 vez, na criação: religado sobre o mesmo estado. Molde:
// tests/porteiro-ok-tg.test.mjs (o montar com naAba false, o comPedidoNoChat e o toqueOk do teste 82), só o mínimo.
function montarProprio() {
  const h = montar({ prefixo: 't52-q-' });
  fs.writeFileSync(path.join(h.env.SESSOES_WPP_DIR, 'config.json'), JSON.stringify({ telegram: { ligado: true, ok: { ligado: true, naAba: false } } }));
  h.cru = criarPorteiro(h.opcoes);
  h.p = comBomba(h.cru);
  h.t += 1000;
  return h;
}
// Toque no botão da mensagem própria, como o getUpdates devolve: o texto e o teclado montados do pedido (compacto ou completo).
function toqueOk(h, p, acao, { messageId, completo = false }) {
  h.nUpd += 1;
  const r = montarOkTg({ ...p, completo });
  return {
    update_id: h.nUpd,
    callback_query: {
      id: `q${h.nUpd}`, from: { id: DONO, is_bot: false, first_name: 'Davi' }, chat_instance: '-1',
      data: `k:${p.codigo}:${{ sim: 's', nao: 'n', info: 'i' }[acao]}`,
      message: {
        message_id: messageId, from: { id: BOT, is_bot: true, first_name: 'Bot de Teste' }, chat: { id: DONO, type: 'private', first_name: 'Davi' },
        date: Math.floor(Date.parse(p.criadoEm) / 1000) + 2, text: r.texto, reply_markup: apiTeclado(r.botoes),
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------

describe('T52: o detalhe do pedido de permissão só no «Mais informações»', () => {
  test('C1. a mensagem com os botões tem a frase e não o detalhe; «Mais informações» abre o bloco com "Detalhe técnico" e [[Sim, Não]]; o Sim na aberta é anotado (sem recado pra aba)', async () => {
    const h = montar();
    const { p, tela } = await comOkNaAba(h);
    const v = ultimaVersao(h, tela);
    const texto = semTags(v.classico);
    assert.ok(texto.includes(`Pedido de OK (permissão do app): ${ACAO}`), v.classico);
    assert.ok(comBotaoDoOk(v, p.codigo));
    assert.ok(v.botoes.flat().some((b) => b.texto === 'Mais informações'));
    assert.ok(!texto.includes('Detalhe técnico'), texto);
    assert.ok(!JSON.stringify(h.tg.chamadas).includes(MARCA_DET), 'o detalhe não sai antes do «Mais informações»');

    const eds = await abrirInfo(h, p, tela);
    assert.equal(eds.length, 1);
    const aberto = semTags(eds[0].args[1].classico);
    assert.ok(aberto.includes(`Pedido de OK (permissão do app): ${ACAO}\n\nDetalhe técnico: ${DET}\nPedido às `), aberto);
    const completo = montarBlocoOk({ ...p, completo: true });
    assert.ok(aberto.endsWith(`\n${completo.texto}`), aberto);
    assert.deepEqual(eds[0].args[1].botoes, completo.botoes);
    assert.deepEqual(rotulos(eds[0].args[1].botoes), [['Sim', 'Não']]);
    assert.equal(okDe(h, p.codigo).toque, null, '«Mais informações» não anota');

    const marca = h.tg.chamadas.length;
    const u = await tocarNaAba(h, p, 'sim', tela);
    assert.deepEqual(respostas(desde(h, marca)), [ANOTEI_SIM], 'o Sim na mensagem aberta (com o detalhe) confere');
    assert.equal(recadosOk(h).length, 0, 'o toque de permissão não vira recado');
    assert.equal(h.entregas.length, 0);
    const t = okDe(h, p.codigo).toque;
    assert.equal(t.acao, 'sim');
    assert.equal(t.updateId, u.update_id);
  });

  test('C2. cancelado sem resposta: a mensagem fechada tem a frase e a linha de fecho e não tem o detalhe (também depois do «Mais informações»)', async () => {
    for (const abrir of [false, true]) {
      const h = montar();
      const { p, tela } = await comOkNaAba(h);
      if (abrir) assert.equal((await abrirInfo(h, p, tela)).length, 1, 'abriu');
      h.t += 9 * MIN;
      mudarPedido(h, p.codigo, { status: 'cancelado', canceladoEm: iso(h.t), motivoCancelamento: 'sem-resposta' });
      const marca = h.tg.chamadas.length;
      await h.p.esperarTelegram(2000);
      assert.equal(okDe(h, p.codigo).fim, 'sem-resposta', String(abrir));
      const ed = ultimaEdicao(h, tela, marca);
      assert.ok(ed, JSON.stringify(desde(h, marca).map((c) => c.metodo)));
      const fechado = semTags(ed.args[1].classico);
      assert.ok(fechado.includes(`Pedido de OK (permissão do app): ${ACAO}`), fechado);
      assert.ok(fechado.endsWith(`Ninguém respondeu até ${horaBRT(iso(h.t))}: a aba seguiu sem essa ação.`), fechado);
      assert.ok(!fechado.includes('Detalhe técnico'), fechado);
      assert.ok(!fechado.includes(MARCA_DET), fechado);
      assert.equal(temR(h.tg.chamadas), false);
      if (!abrir) assert.ok(!JSON.stringify(h.tg.chamadas).includes(MARCA_DET), 'sem o «Mais informações», o detalhe nunca saiu');
    }
  });

  test('C3. na mensagem própria do pedido (fora da tela da aba): a compacta tem a frase e não o detalhe; «Mais informações» edita a mesma mensagem pro completo com "Detalhe técnico" e [[Sim, Não]]; o Sim nela é anotado (sem recado pra aba)', async () => {
    const h = montarProprio();
    aba(h, 'S1', 'Faro');
    ligarTg(h);
    const p = pedidoOk(h);
    await h.p.esperarTelegram(15000);
    const m = okDe(h, p.codigo);
    assert.ok(m && Number.isSafeInteger(m.messageId), 'a mensagem própria do pedido saiu');
    assert.notEqual(m.naAba, true, 'fora da tela da aba');
    const id = m.messageId;
    const envs = h.tg.de('enviarTexto').filter((c) => comBotaoDoOk(c.args[0], p.codigo));
    assert.equal(envs.length, 1);
    const compacta = envs[0].args[0];
    assert.equal(compacta.texto, montarOkTg({ ...p, completo: false }).texto);
    assert.ok(compacta.texto.includes(`Pedido de OK (permissão do app): ${ACAO}`), compacta.texto);
    assert.ok(!compacta.texto.includes('Detalhe técnico'), compacta.texto);
    assert.ok(!JSON.stringify(h.tg.chamadas).includes(MARCA_DET), 'o detalhe não sai antes do «Mais informações»');

    let marca = h.tg.chamadas.length;
    h.tg.lotes.push([toqueOk(h, p, 'info', { messageId: id })]);
    await h.p.esperarTelegram(15000);
    const eds = desde(h, marca).filter((c) => c.metodo === 'editarTexto');
    assert.equal(eds.length, 1);
    assert.equal(eds[0].args[0], id, 'a mesma mensagem');
    const completo = montarOkTg({ ...p, completo: true });
    const SIM = { texto: 'Sim', dados: `k:${p.codigo}:s`, estilo: 'success' };
    const NAO = { texto: 'Não', dados: `k:${p.codigo}:n`, estilo: 'danger' };
    assert.deepEqual(eds[0].args[1], { texto: completo.texto, botoes: [[SIM, NAO]] });
    assert.ok(completo.texto.includes(`Pedido de OK (permissão do app): ${ACAO}\n\nDetalhe técnico: ${DET}\nPedido às `), completo.texto);
    assert.equal(okDe(h, p.codigo).completo, true);
    assert.equal(okDe(h, p.codigo).toque, null, '«Mais informações» não anota');

    marca = h.tg.chamadas.length;
    const s = toqueOk(h, p, 'sim', { messageId: id, completo: true });
    assert.ok(s.callback_query.message.text.includes(`Detalhe técnico: ${DET}`), 'o Sim na mensagem aberta, com o detalhe');
    h.tg.lotes.push([s]);
    await h.p.esperarTelegram(15000);
    await bombear(h.cru);
    assert.deepEqual(respostas(desde(h, marca)), [ANOTEI_SIM], 'o Sim na mensagem aberta (com o detalhe) confere');
    assert.equal(recadosOk(h).length, 0, 'o toque de permissão não vira recado');
    assert.equal(h.entregas.length, 0);
    const t = okDe(h, p.codigo).toque;
    assert.equal(t.acao, 'sim');
    assert.equal(t.updateId, s.update_id);
  });
});
