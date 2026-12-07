// Testes da T50 (PLANO-TELEGRAM.md, "## T50", item 3): o comando `node porteiro.mjs recado-voz --pedido-arquivo <f>`.
// So confere (config, arquivo, formato, id e assinatura) e grava 1 evento `recado-voz` no eventos.jsonl; o que o
// porteiro faz com o evento e de outro disparo. Sempre 1 linha JSON: aceito (exit 0) ou recusado com o motivo (exit 1),
// e o log nunca leva o texto nem a aba do pedido.
// Isolamento: o porteiro roda num processo filho com SESSOES_WPP_DIR, SESSOES_WPP_LOG, CLAUDE_SESSIONS_DIR e
// CLAUDE_PROJECTS_DIR numa pasta temporaria (pastaTemp); o par de chaves nasce aqui. Nada de rede nem do ~/.claude real.
// Rodar: node --test --test-reporter=tap "tests/recado-voz-cli.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pastaTemp } from './lib/pasta-temp.cjs';

const PORTEIRO = fileURLToPath(new URL('../porteiro.mjs', import.meta.url));
const MAX = 64 * 1024; // o MAX_ARQUIVO_LIGACAO do contrato
const PAR = crypto.generateKeyPairSync('ed25519');
const CHAVE_B64 = PAR.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const OUTRA_PRIVADA = crypto.generateKeyPairSync('ed25519').privateKey;
const CHAVES = ['versao', 'id', 'ligacao', 'turno', 'aba', 'texto', 'quando', 'origem', 'espera', 'assinatura'];
const CONFIG_LIGADA = { ligacao: { ligado: true, chavePublica: CHAVE_B64 } };

const sha6 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 6);
const LIGACAO = 'lk-sala-k1';
const ABA = 'Aba-Sigilosa-K1';
const TEXTO = 'TEXTO-SIGILOSO-K1: ver se o relatório de vendas de ontem saiu.';
const idDe = (lig, turno) => `20261207024100-${sha6(lig)}-t${turno}`;

function pedido(mudar = {}, privada = PAR.privateKey) {
  const p = { versao: 1, id: '', ligacao: LIGACAO, turno: 2, aba: ABA, texto: TEXTO, quando: '2026-12-07T02:42:05.000Z', origem: 'ligacao', espera: 300 };
  Object.assign(p, mudar);
  if (!('id' in mudar)) p.id = idDe(p.ligacao, p.turno);
  const t = JSON.stringify([p.versao, p.id, p.ligacao, p.turno, p.aba, p.texto, p.quando, p.origem, p.espera]);
  p.assinatura = crypto.sign(null, Buffer.from(t, 'utf8'), privada).toString('base64');
  return p;
}
// O JSON com espacos depois ate `bytes` bytes (UTF-8)
const comTamanho = (json, bytes) => json + ' '.repeat(bytes - Buffer.byteLength(json, 'utf8'));

// Uma instalacao de teste: a pasta de estado (com o config.json, se `cfg` nao for null), o log e as pastas de sessao,
// todas na pasta temporaria.
function montar(cfg = CONFIG_LIGADA) {
  const raiz = pastaTemp('recado-voz-');
  const env = {
    ...process.env,
    SESSOES_WPP_DIR: path.join(raiz, 'estado'),
    SESSOES_WPP_LOG: path.join(raiz, 'porteiro.log'),
    CLAUDE_SESSIONS_DIR: path.join(raiz, 'sessions'),
    CLAUDE_PROJECTS_DIR: path.join(raiz, 'projects'),
  };
  delete env.SESSOES_WPP_ENSAIO;
  fs.mkdirSync(env.SESSOES_WPP_DIR, { recursive: true });
  if (cfg !== null) fs.writeFileSync(path.join(env.SESSOES_WPP_DIR, 'config.json'), JSON.stringify(cfg));
  const arquivo = (nome, conteudo) => {
    const f = path.join(raiz, nome);
    fs.writeFileSync(f, conteudo);
    return f;
  };
  const rodar = (args) => spawnSync(process.execPath, [PORTEIRO, ...args], { env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  const eventosArq = path.join(env.SESSOES_WPP_DIR, 'eventos.jsonl');
  const log = () => {
    try {
      return fs.readFileSync(env.SESSOES_WPP_LOG, 'utf8');
    } catch {
      return '';
    }
  };
  return { raiz, env, arquivo, rodar, eventosArq, log };
}
const linhaJson = (o) => `${JSON.stringify(o)}\n`;

test('T50 K1. aceito: exit 0, 1 linha {"estado":"aceito","id"}, o eventos.jsonl da pasta temporaria com exatamente 1 evento recado-voz com o pedido de 10 chaves, e o log com o id e sem o texto, a aba nem a assinatura', () => {
  const h = montar();
  const p = pedido();
  const r = h.rodar(['recado-voz', '--pedido-arquivo', h.arquivo('pedido.json', JSON.stringify(p))]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, linhaJson({ estado: 'aceito', id: p.id }));
  assert.equal(r.stderr, '');
  const linhas = fs.readFileSync(h.eventosArq, 'utf8').split('\n').filter(Boolean);
  assert.equal(linhas.length, 1, 'exatamente 1 evento');
  const ev = JSON.parse(linhas[0]);
  assert.deepEqual(Object.keys(ev), ['v', 'tipo', 'at', 'pedido']);
  assert.equal(ev.v, 1);
  assert.equal(ev.tipo, 'recado-voz');
  assert.match(ev.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.ok(Math.abs(Date.now() - Date.parse(ev.at)) < 5 * 60 * 1000, 'at = agora');
  assert.deepEqual(Object.keys(ev.pedido), CHAVES);
  assert.deepEqual(ev.pedido, p);
  const log = h.log();
  assert.ok(log.includes(`porteiro: recado-voz aceito ${p.id}\n`), log);
  assert.equal(log.split('\n').filter(Boolean).length, 1, `1 linha de log: ${log}`);
  for (const segredo of ['TEXTO-SIGILOSO', ABA, p.assinatura]) assert.ok(!log.includes(segredo), `o log nao leva ${segredo.slice(0, 20)}`);
});

test('T50 K2. recusado, por tabela (desligado, arquivo, formato, id, assinatura): exit 1, 1 linha JSON, o eventos.jsonl nao nasce e o log diz so o motivo; gemeos: o mesmo arquivo com a ligacao ligada e o arquivo de 64 KB exatos passam', () => {
  const valido = JSON.stringify(pedido());
  const CASOS = [
    // [nome, motivo, config.json (null = sem o arquivo), o caminho do pedido]
    ['config sem o bloco ligacao', 'desligado', {}, (h) => h.arquivo('p.json', valido)],
    ['sem config.json', 'desligado', null, (h) => h.arquivo('p.json', valido)],
    ['ligacao.ligado false', 'desligado', { ligacao: { ligado: false, chavePublica: CHAVE_B64 } }, (h) => h.arquivo('p.json', valido)],
    ['arquivo inexistente', 'arquivo', CONFIG_LIGADA, (h) => path.join(h.raiz, 'nao-existe.json')],
    ['pasta no lugar do arquivo', 'arquivo', CONFIG_LIGADA, (h) => {
      const d = path.join(h.raiz, 'pasta.json');
      fs.mkdirSync(d);
      return d;
    }],
    ['JSON quebrado', 'arquivo', CONFIG_LIGADA, (h) => h.arquivo('p.json', valido.slice(0, -1))],
    ['64 KB + 1', 'arquivo', CONFIG_LIGADA, (h) => h.arquivo('p.json', comTamanho(valido, MAX + 1))],
    ['formato (versao 2)', 'formato', CONFIG_LIGADA, (h) => h.arquivo('p.json', JSON.stringify(pedido({ versao: 2 })))],
    ['id (meio de outra ligacao)', 'id', CONFIG_LIGADA, (h) => h.arquivo('p.json', JSON.stringify(pedido({ id: idDe('lk-outra-sala', 2) })))],
    ['assinatura (outra chave)', 'assinatura', CONFIG_LIGADA, (h) => h.arquivo('p.json', JSON.stringify(pedido({}, OUTRA_PRIVADA)))],
  ];
  for (const [nome, motivo, cfg, caminho] of CASOS) {
    const h = montar(cfg);
    const r = h.rodar(['recado-voz', '--pedido-arquivo', caminho(h)]);
    assert.equal(r.status, 1, `${nome}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, linhaJson({ estado: 'recusado', motivo }), nome);
    assert.equal(fs.existsSync(h.eventosArq), false, `${nome}: o eventos.jsonl nao nasce`);
    const log = h.log();
    assert.ok(log.includes(`porteiro: recado-voz recusado (${motivo})\n`), `${nome}: ${log}`);
    assert.ok(!log.includes('TEXTO-SIGILOSO') && !log.includes(ABA), `${nome}: o log sem dado do pedido`);
  }
  for (const [nome, conteudo] of [['o pedido valido', valido], ['64 KB exatos (espacos depois do JSON)', comTamanho(valido, MAX)]]) {
    const h = montar();
    const r = h.rodar(['recado-voz', '--pedido-arquivo', h.arquivo('p.json', conteudo)]);
    assert.equal(r.status, 0, `${nome}: ${r.stdout}${r.stderr}`);
    assert.equal(JSON.parse(r.stdout).estado, 'aceito', nome);
    assert.equal(fs.readFileSync(h.eventosArq, 'utf8').split('\n').filter(Boolean).length, 1, nome);
  }
});

test('T50 K3. sem --pedido-arquivo (ou sem o valor) = uso, exit 1, nada gravado, com a ligacao ligada ou desligada (o uso vem antes); o texto de uso do porteiro cita o recado-voz', () => {
  for (const cfg of [CONFIG_LIGADA, {}]) {
    for (const args of [['recado-voz'], ['recado-voz', '--pedido-arquivo'], ['recado-voz', '--pedido-arquivo', '--ensaio']]) {
      const h = montar(cfg);
      const r = h.rodar(args);
      const nome = `${JSON.stringify(args)} ${JSON.stringify(cfg)}`;
      assert.equal(r.status, 1, `${nome}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, linhaJson({ estado: 'recusado', motivo: 'uso' }), nome);
      assert.equal(fs.existsSync(h.eventosArq), false, nome);
      assert.ok(h.log().includes('porteiro: recado-voz recusado (uso)\n'), nome);
    }
  }
  const r = montar().rodar([]);
  assert.match(r.stdout, /node porteiro\.mjs recado-voz --pedido-arquivo <arquivo do pedido assinado>/);
});
