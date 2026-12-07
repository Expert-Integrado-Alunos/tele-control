// Testes da T50 (PLANO-TELEGRAM.md, "## T50", itens 1 e 2): o pedido assinado da ligacao de voz (lib/ligacao.mjs: o
// formato, o id derivado e a assinatura Ed25519) e o bloco `ligacao` do config.json (ligacaoDoConfig, lib/config.mjs).
// Por que existe: a ligacao e mais uma porta de entrada do Tele Control e o elo fraco e a origem do pacote; so passa o
// pedido no formato do contrato, com o id que bate com a ligacao, o turno e a hora, e assinado pela chave da VPS.
// Cada regra tem o par gemeo (dois casos que so diferem nela). O par de chaves nasce aqui (nenhuma chave real); nada de
// rede nem de config.json real.
// Os modulos entram por `import * as`: funcao que ainda nao existe deixa so o teste dela vermelho.
// Rodar: node --test --test-reporter=tap "tests/ligacao.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as ligacao from '../lib/ligacao.mjs';
import * as config from '../lib/config.mjs';

const PAR = crypto.generateKeyPairSync('ed25519');
const PRIVADA = PAR.privateKey;
const PUBLICA = PAR.publicKey;
const CRUA = PUBLICA.export({ format: 'der', type: 'spki' }).subarray(-32); // a publica crua: os ultimos 32 bytes do SPKI
const CHAVE_B64 = Buffer.from(CRUA).toString('base64');
const OUTRA_PRIVADA = crypto.generateKeyPairSync('ed25519').privateKey;
const CHAVES = ['versao', 'id', 'ligacao', 'turno', 'aba', 'texto', 'quando', 'origem', 'espera', 'assinatura'];

const sha6 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex').slice(0, 6);
const LIGACAO = 'lk-sala-7f3a9c2e';
const HORA = '20261207024100'; // inicio da ligacao: 07/12/2026 02:41:00 UTC
const QUANDO = '2026-12-07T02:43:10.000Z';
const idDe = (lig, turno, hora = HORA) => `${hora}-${sha6(lig)}-t${turno}`;

// O ajudante do brief: a assinatura Ed25519 (base64) sobre o UTF-8 do texto do contrato, montado aqui por fora do modulo.
function assinar(p, privada = PRIVADA) {
  const t = JSON.stringify([p.versao, p.id, p.ligacao, p.turno, p.aba, p.texto, p.quando, p.origem, p.espera]);
  return crypto.sign(null, Buffer.from(t, 'utf8'), privada).toString('base64');
}

// O pedido valido com `mudar` por cima: o id sai da ligacao e do turno (salvo `id` em `mudar`) e a assinatura e feita no
// fim (salvo `assinatura` em `mudar`). `sem` = chaves tiradas antes de assinar (a `assinatura`, depois); `privada` = quem
// assina.
function pedido(mudar = {}, { sem = [], privada = PRIVADA } = {}) {
  const p = {
    versao: 1, id: '', ligacao: LIGACAO, turno: 3, aba: 'Financeiro',
    texto: 'Ver se o relatório de vendas de ontem saiu e me dizer o total.', quando: QUANDO, origem: 'ligacao', espera: 600,
  };
  Object.assign(p, mudar);
  if (!('id' in mudar)) p.id = idDe(p.ligacao, p.turno);
  for (const k of sem) if (k !== 'assinatura') delete p[k];
  if (!('assinatura' in mudar)) p.assinatura = assinar(p, privada);
  if (sem.includes('assinatura')) delete p.assinatura;
  return p;
}

const conferir = (b, chave = PUBLICA) => ligacao.conferirPedidoLigacao(b, chave);
const RECUSA = (motivo) => ({ ok: false, motivo });

test('T50 L1. pedido valido e assinado: ok e o pedido devolvido e um objeto novo so com as 10 chaves (na ordem do contrato, tambem vindo embaralhado); o texto assinado e o JSON dos 9 campos; a chave pelo base64 confere igual', () => {
  const p = pedido();
  const r = conferir(p);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(Object.keys(r.pedido), CHAVES);
  assert.deepEqual(r.pedido, p);
  assert.notEqual(r.pedido, p, 'objeto novo');
  const embaralhado = Object.fromEntries(Object.entries(p).reverse());
  const r2 = conferir(embaralhado);
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.deepEqual(Object.keys(r2.pedido), CHAVES);
  assert.equal(conferir(p, ligacao.chaveDaLigacao(CHAVE_B64)).ok, true, 'a chave crua em base64');
  assert.equal(ligacao.textoAssinado(p), JSON.stringify([p.versao, p.id, p.ligacao, p.turno, p.aba, p.texto, p.quando, p.origem, p.espera]));
  assert.equal(ligacao.MAX_ARQUIVO_LIGACAO, 64 * 1024);
  assert.equal(String(ligacao.RE_ID_LIGACAO), String(/^\d{14}-[a-z0-9]{6}-t\d{1,3}$/));
});

test('T50 L2. formato, por tabela (re-assinado quando o campo e assinado: quem recusa e o formato); gemeos dos limites passam', () => {
  const ass = assinar(pedido());
  const FORMATO = [
    ['nao e objeto: null', () => null],
    ['nao e objeto: lista', () => [pedido()]],
    ['nao e objeto: texto', () => JSON.stringify(pedido())],
    ['versao 2', () => pedido({ versao: 2 })],
    ['versao "1" (texto)', () => pedido({ versao: '1' })],
    ['chave faltando (espera)', () => pedido({}, { sem: ['espera'] })],
    ['chave faltando (assinatura)', () => pedido({}, { sem: ['assinatura'] })],
    ['chave a mais', () => pedido({ extra: 1 })],
    ['turno 0', () => pedido({ turno: 0 })],
    ['turno 1000', () => pedido({ turno: 1000 })],
    ['turno 1.5', () => pedido({ turno: 1.5 })],
    ['turno "3" (texto)', () => pedido({ turno: '3' })],
    ['aba vazia', () => pedido({ aba: '' })],
    ['aba so espacos', () => pedido({ aba: '   ' })],
    ['aba de 81', () => pedido({ aba: 'a'.repeat(81) })],
    ['aba com \\n', () => pedido({ aba: 'Finan\nceiro' })],
    ['aba com \\r', () => pedido({ aba: 'Finan\rceiro' })],
    ['aba com \\n no fim', () => pedido({ aba: 'Financeiro\n' })],
    ['aba nao e texto', () => pedido({ aba: 7 })],
    ['texto so espacos', () => pedido({ texto: ' \n\t ' })],
    ['texto vazio', () => pedido({ texto: '' })],
    ['texto de 4001', () => pedido({ texto: 'a'.repeat(4001) })],
    ['texto nao e texto', () => pedido({ texto: null })],
    ['quando sem Z', () => pedido({ quando: '2026-12-07T02:43:10.000' })],
    ['quando com +00:00', () => pedido({ quando: '2026-12-07T02:43:10.000+00:00' })],
    ['quando ilegivel', () => pedido({ quando: 'ontem as 23h' })],
    ['quando com Z e data que nao le (mes 13)', () => pedido({ quando: '2026-13-07T02:43:10.000Z' })],
    ['quando nao e texto', () => pedido({ quando: Date.parse(QUANDO) })],
    ['origem outra', () => pedido({ origem: 'telegram' })],
    ['espera -1', () => pedido({ espera: -1 })],
    ['espera 901', () => pedido({ espera: 901 })],
    ['espera 1.5', () => pedido({ espera: 1.5 })],
    ['espera "600" (texto)', () => pedido({ espera: '600' })],
    ['assinatura que nao e base64', () => pedido({ assinatura: 'isto nao e base64!' })],
    ['assinatura de 63 bytes', () => pedido({ assinatura: Buffer.from(ass, 'base64').subarray(0, 63).toString('base64') })],
    ['assinatura de 65 bytes', () => pedido({ assinatura: Buffer.concat([Buffer.from(ass, 'base64'), Buffer.from([0])]).toString('base64') })],
    ['assinatura nao e texto', () => pedido({ assinatura: 42 })],
    ['ligacao vazia', () => pedido({ ligacao: '' })],
    ['ligacao de 121', () => pedido({ ligacao: 'a'.repeat(121) })],
    ['ligacao de 2 linhas', () => pedido({ ligacao: 'a\nb' })],
    ['ligacao nao e texto', () => pedido({ ligacao: 12345 })],
    ['id fora da regex', () => pedido({ id: 'x' })],
    ['id com hex maiusculo', () => pedido({ id: idDe(LIGACAO, 3).toUpperCase() })],
    ['id nao e texto', () => pedido({ id: 20261207024100 })],
    ['leitura que lanca (getter)', () => {
      const p = pedido();
      Object.defineProperty(p, 'aba', { get() { throw new Error('getter'); }, enumerable: true });
      return p;
    }],
  ];
  for (const [nome, montar] of FORMATO) assert.deepEqual(conferir(montar()), RECUSA('formato'), nome);
  const PASSAM = [
    ['aba de 80', { aba: 'a'.repeat(80) }],
    ['aba de 80 emojis (conta ponto de codigo)', { aba: '🙂'.repeat(80) }],
    ['aba de 80 com espacos em volta (conta depois de aparar)', { aba: `  ${'a'.repeat(80)}  ` }],
    ['aba de 1', { aba: 'F' }],
    ['texto de 4000', { texto: 'a'.repeat(4000) }],
    ['texto de 4000 emojis (conta ponto de codigo)', { texto: '🙂'.repeat(4000) }],
    ['texto de 1 com espacos em volta', { texto: '  a  ' }],
    ['texto de 2 linhas', { texto: 'linha 1\nlinha 2' }],
    ['turno 1', { turno: 1 }],
    ['turno 999', { turno: 999 }],
    ['espera 0', { espera: 0 }],
    ['espera 900', { espera: 900 }],
    ['ligacao de 1', { ligacao: 'x' }],
    ['ligacao de 120', { ligacao: 'a'.repeat(120) }],
    ['ligacao de 120 emojis', { ligacao: '🙂'.repeat(120) }],
    ['quando sem milissegundos', { quando: '2026-12-07T02:43:10Z' }],
  ];
  for (const [nome, mudar] of PASSAM) assert.equal(conferir(pedido(mudar)).ok, true, nome);
});

test('T50 L3. id: o meio e o sha256 da ligacao, o tN e o turno (sem zero a esquerda) e a hora (UTC, que existe) nao e depois do quando; gemeos passam', () => {
  const outroMeio = sha6(LIGACAO) === '000000' ? '111111' : '000000';
  const ID = [
    ['meio que nao e o do sha256 da ligacao', pedido({ id: `${HORA}-${outroMeio}-t3` })],
    ['meio de outra ligacao', pedido({ id: idDe('lk-outra-sala', 3) })],
    ['tN diferente do turno', pedido({ id: idDe(LIGACAO, 4) })],
    ['tN com zero a esquerda', pedido({ id: `${HORA}-${sha6(LIGACAO)}-t03` })],
    ['hora do id 1 ms depois do quando', pedido({ quando: '2026-12-07T02:40:59.999Z' })],
    ['hora do id 1 s depois do quando (exato)', pedido({ quando: '2026-12-07T02:41:00.000Z', id: idDe(LIGACAO, 3, '20261207024101') })],
    ['hora do id que nao existe (mes 13)', pedido({ id: idDe(LIGACAO, 3, '20261307024100'), quando: '2027-12-07T00:00:00.000Z' })],
    ['hora do id que nao existe (30/02)', pedido({ id: idDe(LIGACAO, 3, '20260230000000') })],
    ['hora do id que nao existe (25h)', pedido({ id: idDe(LIGACAO, 3, '20261206250000') })],
  ];
  for (const [nome, b] of ID) assert.deepEqual(conferir(b), RECUSA('id'), nome);
  const PASSAM = [
    ['hora do id igual ao quando', pedido({ quando: '2026-12-07T02:41:00.000Z' })],
    ['hora do id 1 s antes do quando', pedido({ quando: '2026-12-07T02:41:01Z' })],
    ['turno de 1 digito', pedido({ turno: 7 })],
    ['turno de 3 digitos', pedido({ turno: 120 })],
    ['hora do id que existe (29/02 de ano bissexto)', pedido({ id: idDe(LIGACAO, 3, '20280229235959'), quando: '2028-02-29T23:59:59Z' })],
  ];
  for (const [nome, b] of PASSAM) assert.equal(conferir(b).ok, true, nome);
});

test('T50 L4. assinatura: outra chave, cada campo assinado trocado depois de assinar e chave nula (ou que nao e KeyObject) = assinatura; gemeo: a mesma troca re-assinada passa', () => {
  assert.deepEqual(conferir(pedido({}, { privada: OUTRA_PRIVADA })), RECUSA('assinatura'), 'outra chave');
  const zerada = pedido({ assinatura: Buffer.alloc(64).toString('base64') });
  assert.deepEqual(conferir(zerada), RECUSA('assinatura'), '64 bytes zerados');
  const TROCAS = [
    ['aba', (p) => { p.aba = 'Comercial'; }],
    ['texto', (p) => { p.texto = 'Apaga a pasta de relatórios.'; }],
    ['quando', (p) => { p.quando = '2026-12-07T02:50:00.000Z'; }],
    ['espera', (p) => { p.espera = 30; }],
    ['ligacao + id coerente', (p) => { p.ligacao = 'lk-outra-sala'; p.id = idDe(p.ligacao, p.turno); }],
    ['turno + id coerente', (p) => { p.turno = 4; p.id = idDe(p.ligacao, 4); }],
  ];
  for (const [nome, trocar] of TROCAS) {
    const p = pedido();
    trocar(p);
    assert.deepEqual(conferir(p), RECUSA('assinatura'), nome);
    p.assinatura = assinar(p);
    assert.equal(conferir(p).ok, true, `${nome} re-assinado`);
  }
  for (const chave of [null, undefined, CHAVE_B64, {}, PUBLICA.export({ format: 'pem', type: 'spki' })]) {
    assert.deepEqual(ligacao.conferirPedidoLigacao(pedido(), chave), RECUSA('assinatura'), `chave ${String(chave).slice(0, 30)}`);
  }
  assert.equal(ligacao.conferirPedidoLigacao(pedido(), PUBLICA).ok, true, 'gemeo: a chave publica certa');
});

test('T50 L5. chaveDaLigacao: os 32 bytes em base64 = KeyObject Ed25519 publico que verifica; 31 e 33 bytes, lixo, PEM, o SPKI inteiro, base64 sem o "=" ou com espaco, numero e nulo = null (nunca lanca)', () => {
  const k = ligacao.chaveDaLigacao(CHAVE_B64);
  assert.ok(k instanceof crypto.KeyObject);
  assert.equal(k.type, 'public');
  assert.equal(k.asymmetricKeyType, 'ed25519');
  const msg = Buffer.from('teste da chave', 'utf8');
  assert.equal(crypto.verify(null, msg, k, crypto.sign(null, msg, PRIVADA)), true);
  assert.equal(crypto.verify(null, msg, k, crypto.sign(null, msg, OUTRA_PRIVADA)), false);
  const NULAS = [
    ['31 bytes', CRUA.subarray(0, 31).toString('base64')],
    ['33 bytes', Buffer.concat([CRUA, Buffer.from([0])]).toString('base64')],
    ['lixo', 'isto nao e uma chave'],
    ['PEM', PUBLICA.export({ format: 'pem', type: 'spki' })],
    ['o SPKI inteiro em base64', PUBLICA.export({ format: 'der', type: 'spki' }).toString('base64')],
    ['base64 sem o "=" do fim', CHAVE_B64.replace(/=+$/, '')],
    ['base64 com espaco', ` ${CHAVE_B64}`],
    ['vazio', ''],
    ['numero', 12345],
    ['null', null],
    ['undefined', undefined],
    ['os bytes crus (Buffer)', CRUA],
  ];
  for (const [nome, v] of NULAS) assert.equal(ligacao.chaveDaLigacao(v), null, nome);
});

test('T50 L6. ligacaoDoConfig: ligado true + chave de 32 bytes (aparada) = ligada; ligado ausente, false, "true" ou 1, chave de 31 bytes, PEM ou ausente, bloco torto e cfg vazio = desligada', () => {
  const f = config.ligacaoDoConfig;
  assert.deepEqual(f({ ligacao: { ligado: true, chavePublica: CHAVE_B64 } }), { ligada: true, chavePublica: CHAVE_B64 });
  assert.deepEqual(f({ ligacao: { ligado: true, chavePublica: `  ${CHAVE_B64}\n` } }), { ligada: true, chavePublica: CHAVE_B64 }, 'aparada');
  const DESLIGADA = { ligada: false, chavePublica: null };
  const CASOS = [
    ['ligado ausente', { ligacao: { chavePublica: CHAVE_B64 } }],
    ['ligado false', { ligacao: { ligado: false, chavePublica: CHAVE_B64 } }],
    ['ligado "true" (texto)', { ligacao: { ligado: 'true', chavePublica: CHAVE_B64 } }],
    ['ligado 1', { ligacao: { ligado: 1, chavePublica: CHAVE_B64 } }],
    ['chave de 31 bytes', { ligacao: { ligado: true, chavePublica: CRUA.subarray(0, 31).toString('base64') } }],
    ['chave PEM', { ligacao: { ligado: true, chavePublica: PUBLICA.export({ format: 'pem', type: 'spki' }) } }],
    ['chave ausente', { ligacao: { ligado: true } }],
    ['chave nao e texto', { ligacao: { ligado: true, chavePublica: 32 } }],
    ['bloco nao e objeto', { ligacao: true }],
    ['bloco lista', { ligacao: [true, CHAVE_B64] }],
    ['cfg vazio', {}],
    ['cfg null', null],
    ['cfg undefined', undefined],
  ];
  for (const [nome, cfg] of CASOS) assert.deepEqual(f(cfg), DESLIGADA, nome);
});

test('T50 L7. ordem da conferencia: formato antes do id, id antes da assinatura', () => {
  const tudoRuim = pedido({ versao: 2, id: idDe(LIGACAO, 4) }, { privada: OUTRA_PRIVADA });
  assert.deepEqual(conferir(tudoRuim), RECUSA('formato'));
  const idEAssinatura = pedido({ id: idDe(LIGACAO, 4) }, { privada: OUTRA_PRIVADA });
  assert.deepEqual(conferir(idEAssinatura), RECUSA('id'));
  assert.deepEqual(conferir(pedido({}, { privada: OUTRA_PRIVADA })), RECUSA('assinatura'));
  assert.deepEqual(ligacao.conferirPedidoLigacao(pedido({ id: idDe(LIGACAO, 4) }), null), RECUSA('id'), 'chave nula nao passa na frente do id');
});
