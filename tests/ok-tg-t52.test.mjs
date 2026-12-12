// Testes da T52 (PLANO-TELEGRAM.md, "T52 — o pedido de permissão do app sem o comando na mensagem"), parte pura.
// Por que existe: o pedido de permissão do app mostrava o comando inteiro do terminal na mensagem com os botões (caso
// real 11/12/2026: «eu só não quero que apareça esse monte de código feio»). Agora a frase vai na mensagem e o comando
// (o `detalhe` do pedido) só no bloco aberto pelo «Mais informações», na linha `Detalhe técnico: ...`. O compacto e o
// fechado nunca trazem o detalhe; pedido sem detalhe = os textos de antes, byte a byte. O conferirToque remonta os blocos
// do arquivo do pedido: a mensagem aberta com o detalhe confere; com outro detalhe no arquivo, não.
// Funções puras: nada de rede, nada de disco.
// Rodar: node --test "tests/ok-tg-t52.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIBERA, montarOkTg, montarBlocoOk, montarOkTgFechado, montarBlocoOkFechado, conferirToque } from '../lib/ok-tg.mjs';
import { limparParaWhatsApp, definirFuso } from '../lib/formato.mjs';

definirFuso('America/Sao_Paulo');

const CHAT = 700100200;
const BOT = 700900800;
const TITULO = 'Faro';
const DET = 'ls -la "C:/tmp/t52" | head -1';
const PEDIDO = Object.freeze({
  codigo: 'ABCD23',
  tipo: 'permissao',
  destinatarios: null,
  acao: 'A aba quer rodar um comando no terminal: Lista a pasta',
  criadoEm: '2026-12-11T15:00:00.000Z',
  expiraEm: '2026-12-11T15:09:00.000Z',
  libera: LIBERA.demais,
});
const LINHA_PEDIDO = 'Pedido de OK (permissão do app): A aba quer rodar um comando no terminal: Lista a pasta';
const segs = (t) => Math.floor(Date.parse(t) / 1000);
const rotulos = (botoes) => botoes.map((l) => l.map((b) => b.texto));

// O toque como o getUpdates devolve, na mensagem montada (texto e teclado que o porteiro manda)
function toqueEm(msg, acao = 'sim', updateId = 601) {
  return {
    update_id: updateId,
    callback_query: {
      id: `cbq-${updateId}`,
      from: { id: CHAT, is_bot: false, first_name: 'Dono' },
      chat_instance: '-1',
      data: `k:${PEDIDO.codigo}:${{ sim: 's', nao: 'n' }[acao]}`,
      message: {
        message_id: 88,
        from: { id: BOT, is_bot: true, first_name: 'Bot' },
        chat: { id: CHAT, type: 'private', first_name: 'Dono' },
        date: segs(PEDIDO.criadoEm) + 2,
        text: msg.texto,
        reply_markup: { inline_keyboard: msg.botoes.map((l) => l.map((b) => ({ text: b.texto, callback_data: b.dados, ...(b.estilo ? { style: b.estilo } : {}) }))) },
      },
    },
  };
}

test('T52 A1. completo com detalhe: a linha "Detalhe técnico" logo depois da vazia que segue o pedido, teclado [[Sim, Não]]; sem detalhe, vazio, só espaços ou não-texto = o de hoje', () => {
  const r = montarBlocoOk({ ...PEDIDO, detalhe: DET, completo: true });
  assert.deepEqual(r.texto.split('\n'), [
    LINHA_PEDIDO,
    '',
    `Detalhe técnico: ${DET}`,
    'Pedido às 12:00, vale até 12:09.',
    'O Sim libera esta ação, 1 vez; o Não cancela o pedido.',
    '',
    'Posso?',
  ]);
  assert.deepEqual(rotulos(r.botoes), [['Sim', 'Não']]);
  // a mensagem inteira (cabeçalho + bloco) leva a mesma linha
  const m = montarOkTg({ titulo: TITULO, ...PEDIDO, detalhe: DET, completo: true });
  assert.equal(m.texto, `${m.texto.split('\n')[0]}\n${r.texto}`);
  assert.deepEqual(m.botoes, r.botoes);

  // gêmeo: o de hoje (sem a linha) e os detalhes que não contam
  const hoje = montarBlocoOk({ ...PEDIDO, completo: true });
  assert.deepEqual(hoje.texto.split('\n'), [
    LINHA_PEDIDO,
    '',
    'Pedido às 12:00, vale até 12:09.',
    'O Sim libera esta ação, 1 vez; o Não cancela o pedido.',
    '',
    'Posso?',
  ]);
  for (const detalhe of [undefined, null, '', '   ', 5]) {
    assert.deepEqual(montarBlocoOk({ ...PEDIDO, detalhe, completo: true }), hoje, String(detalhe));
    assert.deepEqual(montarOkTg({ titulo: TITULO, ...PEDIDO, detalhe, completo: true }), montarOkTg({ titulo: TITULO, ...PEDIDO, completo: true }), String(detalhe));
  }
});

test('T52 A2. compacto e fechado nunca trazem o detalhe: iguais aos sem detalhe', () => {
  const compacto = montarBlocoOk({ ...PEDIDO, detalhe: DET });
  assert.deepEqual(compacto, montarBlocoOk({ ...PEDIDO }));
  assert.ok(!compacto.texto.includes('Detalhe técnico'));
  assert.ok(!compacto.texto.includes(DET));
  assert.deepEqual(rotulos(compacto.botoes), [['Sim', 'Não'], ['Mais informações']]);
  assert.deepEqual(montarOkTg({ titulo: TITULO, ...PEDIDO, detalhe: DET }), montarOkTg({ titulo: TITULO, ...PEDIDO }));
  const linha = 'Ninguém respondeu: pedido cancelado.';
  const fechado = montarBlocoOkFechado({ ...PEDIDO, detalhe: DET, linha });
  assert.equal(fechado, montarBlocoOkFechado({ ...PEDIDO, linha }));
  assert.ok(!fechado.includes(DET));
  const fechadoTg = montarOkTgFechado({ titulo: TITULO, ...PEDIDO, detalhe: DET, linha });
  assert.deepEqual(fechadoTg, montarOkTgFechado({ titulo: TITULO, ...PEDIDO, linha }));
  assert.ok(!fechadoTg.texto.includes(DET));
});

test('T52 A3. o detalhe passa pela mesma limpeza da ação (limparParaWhatsApp)', () => {
  const sujo = 'git log --oneline — tudo';
  assert.notEqual(limparParaWhatsApp(sujo), sujo, 'o caso tem que ser um que a limpeza altera');
  const linhas = montarBlocoOk({ ...PEDIDO, detalhe: sujo, completo: true }).texto.split('\n');
  assert.equal(linhas[2], `Detalhe técnico: ${limparParaWhatsApp(sujo)}`);
  assert.equal(linhas[2], 'Detalhe técnico: git log --oneline - tudo');
});

test('T52 A4. conferirToque: Sim na mensagem aberta com o detalhe confere (completo); com outro detalhe (ou sem) no arquivo, não; na compacta, confere', () => {
  const doArquivo = { titulo: TITULO, ...PEDIDO, detalhe: DET };
  const aberta = montarOkTg({ ...doArquivo, completo: true });
  assert.deepEqual(rotulos(aberta.botoes), [['Sim', 'Não']]);
  assert.ok(aberta.texto.includes(`\nDetalhe técnico: ${DET}\n`));
  assert.deepEqual(conferirToque(toqueEm(aberta), { pedido: doArquivo, botId: BOT, chatDono: CHAT }), {
    valido: true, acao: 'sim', completo: true, updateId: 601, toqueId: 'cbq-601', messageId: 88,
  });
  // gêmeo 1: o arquivo traz outro detalhe (ou nenhum): o texto aberto não confere
  for (const pedido of [{ ...doArquivo, detalhe: 'rm -rf "C:/tmp/t52"' }, { titulo: TITULO, ...PEDIDO }]) {
    assert.deepEqual(conferirToque(toqueEm(aberta), { pedido, botId: BOT, chatDono: CHAT }), {
      valido: false, motivo: 'texto da mensagem nao confere com o pedido',
    }, String(pedido.detalhe));
  }
  // gêmeo 2: a mensagem compacta do mesmo pedido
  const compacta = montarOkTg({ ...doArquivo });
  assert.deepEqual(conferirToque(toqueEm(compacta, 'sim', 602), { pedido: doArquivo, botId: BOT, chatDono: CHAT }), {
    valido: true, acao: 'sim', completo: false, updateId: 602, toqueId: 'cbq-602', messageId: 88,
  });
});
